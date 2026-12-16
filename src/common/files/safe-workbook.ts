import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Workbook } from 'exceljs';
import { validateXlsx } from './safe-xlsx';

const MAX_SHEETS = 20;
const MAX_ROWS = 5001;
const MAX_COLUMNS = 50;

let activeWorkbooks = 0;

export async function loadSafeWorkbook(
  input: Buffer,
): Promise<Workbook> {
  if (activeWorkbooks >= 1) {
    throw new ServiceUnavailableException(
      'Procesamiento Excel ocupado',
    );
  }

  activeWorkbooks++;

  try {
    await validateXlsx(input);

    const workbook = new Workbook();

    await workbook.xlsx.load(input as unknown as Parameters<typeof workbook.xlsx.load>[0]);

    if (
      workbook.worksheets.length === 0 ||
      workbook.worksheets.length > MAX_SHEETS
    ) {
      throw new BadRequestException(
        'Cantidad de hojas Excel no permitida',
      );
    }

    for (const sheet of workbook.worksheets) {
      if (
        sheet.rowCount > MAX_ROWS ||
        sheet.columnCount > MAX_COLUMNS
      ) {
        throw new BadRequestException(
          'El archivo supera los limites de filas o columnas',
        );
      }
    }

    return workbook;
  } catch (error) {
    if (error instanceof BadRequestException) {
      throw error;
    }

    throw new BadRequestException(
      'No fue posible procesar el archivo Excel',
    );
  } finally {
    activeWorkbooks--;
  }
}
