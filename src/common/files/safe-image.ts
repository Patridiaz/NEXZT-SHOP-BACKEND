import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import sharp from 'sharp';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DIMENSION = 4096;
const MAX_PIXELS = 4096 * 4096;
const MAX_FRAMES = 60;

let activeImages = 0;

const formats: Record<string, string> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

export async function sanitizeImage(
  input: Buffer,
  mime: string,
): Promise<{
  buffer: Buffer;
  extension: string;
  mimetype: string;
}> {
  if (
    !Buffer.isBuffer(input) ||
    input.length === 0 ||
    input.length > MAX_IMAGE_BYTES ||
    !Object.hasOwn(formats, mime)
  ) {
    throw new BadRequestException(
      'Archivo de imagen invalido',
    );
  }

  if (activeImages >= 2) {
    throw new ServiceUnavailableException(
      'Procesamiento de imagenes ocupado',
    );
  }

  activeImages++;

  try {
    const options = {
      limitInputPixels: MAX_PIXELS,
      failOn: 'warning' as const,
      animated: true,
    };

    const metadata = await sharp(
      input, options,
    ).metadata();

    const width = metadata.width || 0;
    const height =
      metadata.pageHeight || metadata.height || 0;

    const frames = metadata.pages || 1;

    if (
      metadata.format !== formats[mime] ||
      width < 1 ||
      height < 1 ||
      width > MAX_DIMENSION ||
      height > MAX_DIMENSION ||
      frames < 1 ||
      frames > MAX_FRAMES ||
      width * height * frames > MAX_PIXELS
    ) {
      throw new BadRequestException(
        'Formato o dimensiones no permitidas',
      );
    }

    const image = sharp(input, options)
      .timeout({ seconds: 15 });

    let output: Buffer;
    let extension: string;
    let mimetype: string;

    if (metadata.format === 'gif') {
      output = await image.gif({
        effort: 3,
      }).toBuffer();

      extension = '.gif';
      mimetype = 'image/gif';
    } else {
      if (frames === 1) {
        image.rotate();
      }

      output = await image.webp({
        quality: 85,
        effort: 3,
      }).toBuffer();

      extension = '.webp';
      mimetype = 'image/webp';
    }

    if (
      output.length === 0 ||
      output.length > MAX_IMAGE_BYTES
    ) {
      throw new BadRequestException(
        'Imagen procesada supera el limite permitido',
      );
    }

    return {
      buffer: output,
      extension,
      mimetype,
    };
  } catch (error) {
    if (error instanceof BadRequestException) {
      throw error;
    }

    throw new BadRequestException(
      'No fue posible procesar la imagen',
    );
  } finally {
    activeImages--;
  }
}
