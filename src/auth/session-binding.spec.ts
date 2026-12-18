import {
  createSessionBinding,
  matchesSessionBinding,
} from './session-binding';
import { User, UserRole } from '../users/user.entity';

describe('Seguridad de sesiones', () => {
  const secret = 'test-secret-only-not-for-production';

  const user = {
    id: 1,
    sessionVersion: '1',
    sessionGeneration: 'b94a072d-65d8-4304-8a14-788b4e623fa9',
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

  it('distingue versiones consecutivas aun por encima del máximo entero seguro de JS', () => {
    const previous = createSessionBinding({ ...user, sessionVersion: '9007199254740992' }, secret);
    const current = createSessionBinding({ ...user, sessionVersion: '9007199254740993' }, secret);
    expect(matchesSessionBinding(previous, current)).toBe(false);
  });

  it('rechaza una generación ausente y distingue cuentas con el mismo id', () => {
    expect(() => createSessionBinding({ ...user, sessionGeneration: '' }, secret)).toThrow();
    expect(createSessionBinding({
      ...user, sessionGeneration: 'fde33dd5-36d4-46dd-bde3-f46443ea0ca2',
    }, secret)).not.toBe(original);
  });

  it('no admite una versión sin inicializar', () => {
    expect(() => createSessionBinding({ ...user, sessionVersion: '' }, secret)).toThrow();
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
