import express from 'express';
import { once } from 'node:events';
import {
  createSecurityHeaders,
  createHttpRateLimits,
} from './http-security';

describe('Seguridad HTTP', () => {
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;

  beforeEach(async () => {
    const app = express();

    app.set('trust proxy', 1);

    app.use(createSecurityHeaders());

    const limits = createHttpRateLimits(5, 2);

    app.use(limits.general);
    app.use('/auth', limits.authentication);

    app.get('/test', (_req, res) => {
      res.json({ ok: true });
    });

    app.post('/auth/login', (_req, res) => {
      res.json({ ok: true });
    });

    server = app.listen(0, '127.0.0.1');

    await once(server, 'listening');

    const address = server.address();

    if (!address || typeof address === 'string') {
      throw new Error('Servidor de prueba no disponible');
    }

    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    if (server) {
      server.closeAllConnections();

      await new Promise<void>((resolve, reject) => {
        server.close(error => {
          if (error) reject(error);
          else resolve();
        });
      });
    }
  });

  it('incorpora encabezados HTTP seguros', async () => {
    const response = await fetch(`${baseUrl}/test`);

    expect(response.status).toBe(200);

    expect(response.headers.get('x-content-type-options'))
      .toBe('nosniff');

    expect(response.headers.get('x-frame-options'))
      .toBe('DENY');

    expect(response.headers.get('referrer-policy'))
      .toBe('no-referrer');

    expect(response.headers.get('content-security-policy'))
      .toBeTruthy();

    expect(response.headers.get('x-powered-by'))
      .toBeNull();
  });

  it('bloquea solicitudes generales excesivas', async () => {
    for (let i = 0; i < 5; i++) {
      const response = await fetch(`${baseUrl}/test`);
      expect(response.status).toBe(200);
    }

    const blocked = await fetch(`${baseUrl}/test`);

    expect(blocked.status).toBe(429);

    expect(blocked.headers.get('retry-after'))
      .toBeTruthy();
  });

  it('limita solicitudes de autenticacion', async () => {
    for (let i = 0; i < 2; i++) {
      const response = await fetch(
        `${baseUrl}/auth/login`,
        { method: 'POST' },
      );

      expect(response.status).toBe(200);
    }

    const blocked = await fetch(
      `${baseUrl}/auth/login`,
      { method: 'POST' },
    );

    expect(blocked.status).toBe(429);
  });

  it('mantiene limites independientes por IP', async () => {
    const login = (ip: string) =>
      fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'X-Forwarded-For': ip,
        },
      });

    expect((await login('192.0.2.10')).status)
      .toBe(200);

    expect((await login('192.0.2.10')).status)
      .toBe(200);

    expect((await login('192.0.2.10')).status)
      .toBe(429);

    expect((await login('192.0.2.20')).status)
      .toBe(200);
  });

  it('impide evadir limites cambiando IP inicial del proxy', async () => {
    const login = (forwarded: string) =>
      fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'X-Forwarded-For': forwarded,
        },
      });

    expect((await login('192.0.2.1, 192.0.2.10')).status)
      .toBe(200);

    expect((await login('192.0.2.2, 192.0.2.10')).status)
      .toBe(200);

    expect((await login('192.0.2.3, 192.0.2.10')).status)
      .toBe(429);
  });
});
