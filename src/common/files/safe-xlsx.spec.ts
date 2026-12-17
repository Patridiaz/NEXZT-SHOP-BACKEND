import { Workbook } from 'exceljs';
import { validateXlsx } from './safe-xlsx';
import { loadSafeWorkbook } from './safe-workbook';

describe('Seguridad XLSX', () => {
  async function validWorkbook() {
    const workbook = new Workbook();

    const sheet = workbook.addWorksheet(
      'Plantilla Productos',
    );

    sheet.addRow(['Codigo', 'Nombre', 'Stock']);
    sheet.addRow(['TEST-001', 'Producto', 10]);

    return Buffer.from(
      await workbook.xlsx.writeBuffer(),
    );
  }

  it('acepta un XLSX valido', async () => {
    await expect(
      validateXlsx(await validWorkbook()),
    ).resolves.toBeUndefined();
  });

  it('recupera correctamente los datos', async () => {
    const workbook = await loadSafeWorkbook(
      await validWorkbook(),
    );

    const sheet = workbook.getWorksheet(
      'Plantilla Productos',
    )!;

    expect(sheet.getCell('A2').value).toBe('TEST-001');
    expect(sheet.getCell('C2').value).toBe(10);
  });

  it('rechaza archivos de texto', async () => {
    await expect(
      validateXlsx(
        Buffer.from('Archivo falso'),
      ),
    ).rejects.toThrow();
  });

  it('rechaza ZIP truncado', async () => {
    const input = await validWorkbook();

    await expect(
      validateXlsx(input.subarray(0, 100)),
    ).rejects.toThrow();
  });

  it('rechaza archivos superiores a diez MiB', async () => {
    await expect(
      validateXlsx(
        Buffer.alloc(10 * 1024 * 1024 + 1),
      ),
    ).rejects.toThrow();
  });

  it('rechaza exceso de columnas', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Productos');

    sheet.getCell(1, 51).value = 'Fuera de limite';

    const buffer = Buffer.from(
      await workbook.xlsx.writeBuffer(),
    );

    await expect(
      loadSafeWorkbook(buffer),
    ).rejects.toThrow();
  });

  it('rechaza exceso de filas', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Productos');

    sheet.getCell(5002, 1).value = 'Fuera de limite';

    const buffer = Buffer.from(
      await workbook.xlsx.writeBuffer(),
    );

    await expect(
      loadSafeWorkbook(buffer),
    ).rejects.toThrow();
  });

  it('rechaza exceso de hojas', async () => {
    const workbook = new Workbook();

    for (let i = 1; i <= 21; i++) {
      workbook.addWorksheet(`Hoja-${i}`);
    }

    const buffer = Buffer.from(
      await workbook.xlsx.writeBuffer(),
    );

    await expect(
      loadSafeWorkbook(buffer),
    ).rejects.toThrow();
  });
});
