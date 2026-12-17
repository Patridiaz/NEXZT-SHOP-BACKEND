import * as crypto from 'node:crypto';

export function buildSignature(
  params: Record<string, string>,
  secretKey: string,
): string {
  const keys = Object.keys(params).sort();

  const stringToSign = keys
    .map(key => `${key}${params[key]}`)
    .join('');

  return crypto
    .createHmac('sha256', secretKey)
    .update(stringToSign)
    .digest('hex');
}
