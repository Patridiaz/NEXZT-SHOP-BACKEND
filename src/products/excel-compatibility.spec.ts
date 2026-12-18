import { Workbook } from 'exceljs';

describe('Compatibilidad ExcelJS', () => {
  it('genera y recupera datos de productos', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Productos');

    sheet.addRow([
      'Codigo',
      'Nombre',
      'Precio',
      'Stock',
    ]);

    sheet.addRow([
      'TEST-001',
      'Producto de prueba',
      1000,
      10,
    ]);

    const buffer = await workbook.xlsx.writeBuffer();

    const restored = new Workbook();
    await restored.xlsx.load(buffer);

    const result = restored.getWorksheet('Productos')!;

    expect(result.getCell('A2').value).toBe('TEST-001');
    expect(result.getCell('B2').value).toBe('Producto de prueba');
    expect(result.getCell('C2').value).toBe(1000);
    expect(result.getCell('D2').value).toBe(10);
  });

  it('conserva caracteres especiales y acentos', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Productos');

    sheet.addRow([
      'Pokémon',
      'Edición especial',
      'Ñandú',
    ]);

    const buffer = await workbook.xlsx.writeBuffer();

    const restored = new Workbook();
    await restored.xlsx.load(buffer);

    const result = restored.getWorksheet('Productos')!;

    expect(result.getCell('A1').value).toBe('Pokémon');
    expect(result.getCell('B1').value).toBe('Edición especial');
    expect(result.getCell('C1').value).toBe('Ñandú');
  });

  it('conserva multiples hojas', async () => {
    const workbook = new Workbook();

    workbook.addWorksheet('Productos').addRow(['Producto']);
    workbook.addWorksheet('Marcas').addRow(['Marca']);
    workbook.addWorksheet('Categorias').addRow(['Categoria']);

    const buffer = await workbook.xlsx.writeBuffer();

    const restored = new Workbook();
    await restored.xlsx.load(buffer);

    expect(restored.worksheets).toHaveLength(3);
    expect(restored.getWorksheet('Productos')).toBeDefined();
    expect(restored.getWorksheet('Marcas')).toBeDefined();
    expect(restored.getWorksheet('Categorias')).toBeDefined();
  });

  it('conserva formatos y encabezados', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Inventario');

    sheet.columns = [
      { header: 'Codigo', key: 'code', width: 20 },
      { header: 'Precio', key: 'price', width: 15 },
    ];

    sheet.getRow(1).font = { bold: true };

    sheet.addRow({
      code: 'TEST-002',
      price: 5000,
    });

    const buffer = await workbook.xlsx.writeBuffer();

    const restored = new Workbook();
    await restored.xlsx.load(buffer);

    const result = restored.getWorksheet('Inventario')!;

    expect(result.getCell('A1').value).toBe('Codigo');
    expect(result.getCell('A1').font.bold).toBe(true);
    expect(result.getColumn(1).width).toBe(20);
    expect(result.getCell('B2').value).toBe(5000);
  });

  it('conserva codigos con ceros iniciales', async () => {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('Productos');

    sheet.addRow(['000123456789']);

    const buffer = await workbook.xlsx.writeBuffer();

    const restored = new Workbook();
    await restored.xlsx.load(buffer);

    expect(
      restored.getWorksheet('Productos')!.getCell('A1').value,
    ).toBe('000123456789');
  });

  it('rechaza archivos que no son documentos Excel', async () => {
    const workbook = new Workbook();

    await expect(
      workbook.xlsx.load(
        new TextEncoder().encode('Archivo invalido').buffer,
      ),
    ).rejects.toThrow();
  });
});
