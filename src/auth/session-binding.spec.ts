import {
  createSessionBinding,
  matchesSessionBinding,
} from './session-binding';
import { User, UserRole } from '../users/user.entity';

describe('Seguridad de sesiones', () => {
  const secret = 'test-secret-only-not-for-production';

  const user = {
    id: 1,
    password: 'hash-original',
    email: 'test@example.com',
    role: UserRole.ADMIN,
  } as User;

  const original = createSessionBinding(user, secret);

  it('acepta una sesion vigente', () => {
    expect(matchesSessionBinding(
      original,
      createSessionBinding(user, secret),
    )).toBe(true);
  });

  it('invalida sesion al cambiar contrasena', () => {
    const changed = {
      ...user,
      password: 'hash-nuevo',
    };

    expect(matchesSessionBinding(
      original,
      createSessionBinding(changed, secret),
    )).toBe(false);
  });

  it('invalida sesion al cambiar correo', () => {
    const changed = {
      ...user,
      email: 'new@example.com',
    };

    expect(matchesSessionBinding(
      original,
      createSessionBinding(changed, secret),
    )).toBe(false);
  });

  it('invalida sesion al cambiar rol', () => {
    const changed = {
      ...user,
      role: UserRole.CUSTOMER,
    };

    expect(matchesSessionBinding(
      original,
      createSessionBinding(changed, secret),
    )).toBe(false);
  });

  it('rechaza sesiones de otro usuario', () => {
    expect(matchesSessionBinding(
      original,
      createSessionBinding(
        { ...user, id: 2 },
        secret,
      ),
    )).toBe(false);
  });

  it('rechaza tokens antiguos sin firma de sesion', () => {
    expect(matchesSessionBinding(
      undefined,
      original,
    )).toBe(false);
  });

  it('rechaza firmas malformadas', () => {
    for (const value of [
      null,
      '',
      123,
      {},
      'z'.repeat(64),
      'a'.repeat(63),
    ]) {
      expect(matchesSessionBinding(
        value,
        original,
      )).toBe(false);
    }
  });

  it('invalida sesiones al rotar el secreto', () => {
    expect(matchesSessionBinding(
      original,
      createSessionBinding(user, 'another-secret'),
    )).toBe(false);
  });
});
