import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateXlsx } from './safe-xlsx';
import { loadSafeWorkbook } from './safe-workbook';
import { ExcelService } from '../../excel/excel.service';

describe('Limites avanzados XLSX', () => {
  function fixture(name: string) {
    return readFileSync(
      join(__dirname, 'fixtures', name),
    );
  }

  it.each([
    'oversized-entry.xlsx',
    'oversized-total.xlsx',
    'macro.xlsx',
    'duplicate-entry.xlsx',
  ])('rechaza archivo restringido: %s', async name => {
    await expect(
      validateXlsx(fixture(name)),
    ).rejects.toThrow();
  });

  it('acepta la plantilla oficial Nextz', async () => {
    const repo = {
      find: jest.fn(async () => []),
    };

    const manager = {
      getRepository: jest.fn(() => repo),
    };

    const service = new ExcelService(
      repo as any,
      repo as any,
      repo as any,
      repo as any,
      manager as any,
    );

    const buffer =
      await service.generateProductTemplate();

    const workbook = await loadSafeWorkbook(
      Buffer.from(buffer),
    );

    expect(workbook.worksheets).toHaveLength(7);

    const sheet = workbook.getWorksheet(
      'Plantilla Productos',
    )!;

    expect(sheet.columnCount).toBe(17);
    expect(sheet.getCell('A2').value).toBe('PROD-001');
    expect(sheet.getCell('Q1').value).toBe('maxStock');
  });
});
