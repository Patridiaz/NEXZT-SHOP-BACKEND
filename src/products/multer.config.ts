import { BadRequestException } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { memoryStorage } from 'multer';
import { extname } from 'node:path';
import { MAX_IMAGE_BYTES } from '../common/files/safe-image';

const allowedImages: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

export const multerOptions: MulterOptions = {
  storage: memoryStorage(),

  limits: {
    fileSize: MAX_IMAGE_BYTES,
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
      !Object.hasOwn(allowedImages, extension) ||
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
