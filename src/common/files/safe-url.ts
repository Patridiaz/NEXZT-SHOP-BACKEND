function validText(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 2048 &&
    value === value.trim() &&
    !/[\s\\\u0000-\u001f\u007f]/u.test(value);
}

function safeHttps(value: string): boolean {
  if (!/^https:\/\//i.test(value)) {
    return false;
  }

  try {
    const url = new URL(value);

    return url.protocol === 'https:' &&
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !url.port;
  } catch {
    return false;
  }
}

export function isSafeImageUrl(value: unknown): boolean {
  if (!validText(value)) return false;

  if (/^\/uploads\/[a-z0-9_-]+\.(jpg|jpeg|png|gif|webp)$/i.test(value)) {
    return true;
  }

  return safeHttps(value);
}

export function isSafeNavigationUrl(value: unknown): boolean {
  if (!validText(value)) return false;

  if (value.startsWith('/') && !value.startsWith('//')) {
    try {
      const decoded = decodeURIComponent(value);

      if (
        decoded.startsWith('//') ||
        /[\s\\\u0000-\u001f\u007f]/u.test(decoded) ||
        decoded.split(/[/?#]/).some(
          part => part === '..' || part === '.',
        )
      ) {
        return false;
      }

      return new URL(
        value, 'https://nextz.cl',
      ).origin === 'https://nextz.cl';
    } catch {
      return false;
    }
  }

  return safeHttps(value);
}
