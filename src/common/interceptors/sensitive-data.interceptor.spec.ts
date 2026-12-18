import {
  sanitizeSensitiveData,
} from './sensitive-data.interceptor';

describe('Proteccion de datos sensibles', () => {
  it('elimina contrasenas', () => {
    expect(
      sanitizeSensitiveData({
        id: 1,
        name: 'Cliente',
        password: 'hash-ficticio',
      }),
    ).toEqual({
      id: 1,
      name: 'Cliente',
    });
  });

  it('elimina tokens de recuperacion', () => {
    expect(
      sanitizeSensitiveData({
        id: 1,
        resetPasswordToken: 'token-ficticio',
        resetPasswordExpires: new Date(),
      }),
    ).toEqual({ id: 1 });
  });

  it('protege objetos anidados', () => {
    expect(
      sanitizeSensitiveData({
        seller: {
          id: 1,
          password: 'hash-ficticio',
          sessionVersion: '9',
          sessionGeneration: 'b94a072d-65d8-4304-8a14-788b4e623fa9',
        },
      }),
    ).toEqual({
      seller: { id: 1 },
    });
  });

  it('protege arreglos de objetos', () => {
    expect(
      sanitizeSensitiveData([
        { id: 1, password: 'hash-1' },
        { id: 2, password: 'hash-2' },
      ]),
    ).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('elimina hashes de acceso de invitados', () => {
    expect(
      sanitizeSensitiveData({
        id: 1,
        guestAccessTokenHash: 'hash-ficticio',
      }),
    ).toEqual({ id: 1 });
  });

  it('conserva tokens de acceso legitimos', () => {
    const value = {
      access_token: 'jwt-ficticio',
      guestAccessToken: 'token-ficticio',
    };

    expect(sanitizeSensitiveData(value)).toEqual(value);
  });

  it('conserva fechas y buffers', () => {
    const date = new Date();
    const buffer = Buffer.from('test');

    const result = sanitizeSensitiveData({
      date,
      buffer,
    });

    expect(result.date).toBe(date);
    expect(result.buffer).toBe(buffer);
  });

  it('conserva valores comerciales administrativos', () => {
    const value = {
      price: 1000,
      costPrice: 500,
      stock: 20,
    };

    expect(sanitizeSensitiveData(value)).toEqual(value);
  });
});
