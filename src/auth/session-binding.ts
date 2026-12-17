import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import { User } from '../users/user.entity';

export function createSessionBinding(
  user: User,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update('nextz-session-v1:')
    .update(JSON.stringify([
      user.id,
      user.password,
      user.email,
      user.role,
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
