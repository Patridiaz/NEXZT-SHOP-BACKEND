import sharp from 'sharp';
import { sanitizeImage } from './safe-image';

describe('Seguridad de imagenes', () => {
  async function png(width = 100, height = 100) {
    return sharp({
      create: {
        width,
        height,
        channels: 3,
        background: '#ffffff',
      },
    }).png().toBuffer();
  }

  it('convierte PNG valido a WebP', async () => {
    const result = await sanitizeImage(
      await png(),
      'image/png',
    );

    expect(result.extension).toBe('.webp');

    const meta = await sharp(
      result.buffer,
    ).metadata();

    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(100);
  });

  it('rechaza contenido HTML con MIME de imagen', async () => {
    await expect(
      sanitizeImage(
        Buffer.from('<html>Archivo falso</html>'),
        'image/png',
      ),
    ).rejects.toThrow();
  });

  it('rechaza formato diferente al MIME declarado', async () => {
    await expect(
      sanitizeImage(await png(), 'image/jpeg'),
    ).rejects.toThrow();
  });

  it('rechaza imagen demasiado ancha', async () => {
    await expect(
      sanitizeImage(
        await png(4097, 10),
        'image/png',
      ),
    ).rejects.toThrow();
  });

  it('rechaza imagen superior a cinco MiB', async () => {
    await expect(
      sanitizeImage(
        Buffer.alloc(5 * 1024 * 1024 + 1),
        'image/png',
      ),
    ).rejects.toThrow();
  });

  it('rechaza SVG', async () => {
    await expect(
      sanitizeImage(
        Buffer.from('<svg></svg>'),
        'image/svg+xml',
      ),
    ).rejects.toThrow();
  });

  it('conserva formato GIF valido', async () => {
    const gif = await sharp(await png())
      .gif()
      .toBuffer();

    const result = await sanitizeImage(
      gif,
      'image/gif',
    );

    expect(result.extension).toBe('.gif');

    const meta = await sharp(
      result.buffer,
    ).metadata();

    expect(meta.format).toBe('gif');
  });
});
