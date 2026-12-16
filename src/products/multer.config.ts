import { BadRequestException } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { diskStorage } from 'multer';
import { extname } from 'node:path';
import { randomUUID } from 'node:crypto';

const allowedImages: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

export const multerOptions: MulterOptions = {
  storage: diskStorage({
    destination: './uploads',

    filename: (_req, file, callback) => {
      const extension = extname(
        file.originalname,
      ).toLowerCase();

      callback(null, `${randomUUID()}${extension}`);
    },
  }),

  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 50,
    fieldSize: 64 * 1024,
    parts: 51,
  },

  fileFilter: (_req, file, callback) => {
    const extension = extname(
      file.originalname,
    ).toLowerCase();

    if (
      !Object.prototype.hasOwnProperty.call(
        allowedImages,
        extension,
      ) ||
      allowedImages[extension] !== file.mimetype
    ) {
      return callback(
        new BadRequestException(
          'Formato de imagen no permitido',
        ),
        false,
      );
    }

    callback(null, true);
  },
};
