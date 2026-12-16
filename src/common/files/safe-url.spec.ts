import {
  isSafeImageUrl,
  isSafeNavigationUrl,
} from './safe-url';

describe('Seguridad de URLs', () => {
  it.each([
    '/uploads/defecto-img.png',
    '/uploads/12345678-abcd.webp',
    'https://nextz.cl/image.png',
    'https://cdn.example.com/image.webp',
  ])('acepta imagen valida: %s', value => {
    expect(isSafeImageUrl(value)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'file:///tmp/image.png',
    'http://example.com/image.png',
    '//example.com/image.png',
    '/uploads/../archivo.png',
    '/uploads/%2e%2e/archivo.png',
    '/uploads/documento.html',
    'https://user:pass@example.com/image.png',
    'https://example.com:8080/image.png',
  ])('rechaza imagen invalida: %s', value => {
    expect(isSafeImageUrl(value)).toBe(false);
  });

  it.each([
    '/productos/123',
    '/productos?categoria=cartas',
    'https://nextz.cl/productos',
  ])('acepta enlace valido: %s', value => {
    expect(isSafeNavigationUrl(value)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    '//example.com',
    '/%2fexample.com',
    '/productos/../admin',
    'http://example.com',
    'https://user:pass@example.com',
  ])('rechaza enlace invalido: %s', value => {
    expect(isSafeNavigationUrl(value)).toBe(false);
  });
});
