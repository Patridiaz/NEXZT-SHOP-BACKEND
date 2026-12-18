import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  StreamableFile,
} from '@nestjs/common';

import { Observable, map } from 'rxjs';

const sensitiveFields = new Set([
  'password',
  'sessionVersion',
  'sessionGeneration',
  'resetPasswordToken',
  'resetPasswordExpires',
  'guestAccessTokenHash',
]);

export function sanitizeSensitiveData(value: any): any {
  if (
    value === null ||
    value === undefined ||
    typeof value !== 'object' ||
    value instanceof Date ||
    Buffer.isBuffer(value) ||
    value instanceof StreamableFile
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(sanitizeSensitiveData);
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !sensitiveFields.has(key))
      .map(([key, entry]) => [
        key,
        sanitizeSensitiveData(entry),
      ]),
  );
}

@Injectable()
export class SensitiveDataInterceptor
  implements NestInterceptor {

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<any> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    return next.handle().pipe(
      map(sanitizeSensitiveData),
    );
  }
}
