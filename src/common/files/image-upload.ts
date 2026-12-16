import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sanitizeImage } from './safe-image';

export async function withValidatedImage<T>(
  file: Express.Multer.File | undefined,
  action: (
    validated: Express.Multer.File | undefined,
  ) => Promise<T>,
): Promise<T> {
  if (!file) {
    return action(undefined);
  }

  const sanitized = await sanitizeImage(
    file.buffer,
    file.mimetype,
  );

  const filename =
    randomUUID() + sanitized.extension;

  const destination = resolve(
    process.cwd(), 'uploads',
  );

  const path = resolve(destination, filename);

  try {
    await writeFile(path, sanitized.buffer, {
      flag: 'wx',
      mode: 0o644,
    });
  } catch (error) {
    throw error;
  }

  const validated: Express.Multer.File = {
    ...file,
    filename,
    destination,
    path,
    mimetype: sanitized.mimetype,
    size: sanitized.buffer.length,
    buffer: sanitized.buffer,
  };

  try {
    return await action(validated);
  } catch (error) {
    // Una operacion fallida podria haber confirmado
    // datos antes de perder la conexion.
    // No eliminar archivos referenciados sin verificar BD.
    throw error;
  }
}
