import { BadRequestException } from '@nestjs/common';
import * as yauzl from 'yauzl';

export const MAX_XLSX_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_ENTRIES = 500;

export async function validateXlsx(
  input: Buffer,
): Promise<void> {
  if (
    !Buffer.isBuffer(input) ||
    input.length < 4 ||
    input.length > MAX_XLSX_BYTES ||
    input.readUInt32LE(0) !== 0x04034b50
  ) {
    throw new BadRequestException(
      'Archivo XLSX invalido',
    );
  }

  return new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(input, {
      lazyEntries: true,
      validateEntrySizes: true,
      strictFileNames: true,
      autoClose: true,
    }, (error, zip) => {
      if (error || !zip) {
        reject(new BadRequestException(
          'Estructura XLSX invalida',
        ));
        return;
      }

      let finished = false;
      let count = 0;
      let declaredTotal = 0;
      let actualTotal = 0;

      const names = new Set<string>();

      const fail = () => {
        if (finished) return;

        finished = true;
        zip.close();

        reject(new BadRequestException(
          'Archivo XLSX invalido o excede los limites permitidos',
        ));
      };

      zip.on('error', fail);

      zip.on('entry', entry => {
        if (finished) return;

        count++;

        const name = entry.fileName;
        const lowerName = name.toLowerCase();

        declaredTotal += entry.uncompressedSize;

        if (
          count > MAX_ENTRIES ||
          names.has(lowerName) ||
          entry.uncompressedSize > MAX_ENTRY_BYTES ||
          declaredTotal > MAX_TOTAL_BYTES ||
          (entry.generalPurposeBitFlag & 1) !== 0 ||
          ![0, 8].includes(entry.compressionMethod) ||
          name.includes('\\') ||
          name.includes(':') ||
          name.startsWith('/') ||
          name.split('/').includes('..') ||
          lowerName.includes('vbaproject') ||
          lowerName.startsWith('xl/activex/') ||
          lowerName.startsWith('xl/embeddings/') ||
          lowerName.startsWith('xl/externallinks/')
        ) {
          fail();
          return;
        }

        names.add(lowerName);

        if (name.endsWith('/')) {
          if (entry.uncompressedSize !== 0) {
            fail();
            return;
          }

          zip.readEntry();
          return;
        }

        zip.openReadStream(entry, (err, stream) => {
          if (finished) {
            stream?.destroy();
            return;
          }

          if (err || !stream) {
            fail();
            return;
          }

          let entryBytes = 0;

          stream.on('error', fail);

          stream.on('data', (chunk: Buffer) => {
            if (finished) return;

            entryBytes += chunk.length;
            actualTotal += chunk.length;

            if (
              entryBytes > MAX_ENTRY_BYTES ||
              actualTotal > MAX_TOTAL_BYTES ||
              entryBytes > entry.uncompressedSize
            ) {
              stream.destroy();
              fail();
            }
          });

          stream.on('end', () => {
            if (finished) return;

            if (
              entryBytes !== entry.uncompressedSize
            ) {
              fail();
              return;
            }

            zip.readEntry();
          });
        });
      });

      zip.on('end', () => {
        if (finished) return;

        if (
          !names.has('[content_types].xml') ||
          !names.has('xl/workbook.xml') ||
          actualTotal !== declaredTotal
        ) {
          fail();
          return;
        }

        finished = true;
        resolve();
      });

      zip.readEntry();
    });
  });
}
