import { UnauthorizedException } from '@nestjs/common';
import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import { User } from '../users/user.entity';

export function createSessionBinding(
  user: User,
  secret: string,
): string {
  if (typeof user.sessionGeneration !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(user.sessionGeneration) ||
      typeof user.sessionVersion !== 'string' || !/^[1-9][0-9]*$/.test(user.sessionVersion)) {
    throw new UnauthorizedException();
  }

  // La versión queda autenticada dentro de sb sin publicar el contador en el JWT.
  return createHmac('sha256', secret)
    .update('nextz-session-v3:')
    .update(JSON.stringify([
      user.id,
      user.password,
      user.email,
      user.role,
      user.sessionVersion,
      user.sessionGeneration,
    ]))
    .digest('hex');
}

export function matchesSessionBinding(
  received: unknown,
  expected: string,
): boolean {
  if (
    typeof received !== 'string' ||
    !/^[a-f0-9]{64}$/.test(received)
  ) {
    return false;
  }

  return timingSafeEqual(
    Buffer.from(received, 'hex'),
    Buffer.from(expected, 'hex'),
  );
}
