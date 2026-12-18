import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { createSessionBinding } from '../src/auth/session-binding';
import { LocationsService } from '../src/locations/locations.service';
import { MailService } from '../src/mail/mail.service';
import { SettingsService } from '../src/settings/settings.service';
import { SubdivisionsService } from '../src/subdivisions/subdivisions.service';
import { TasksService } from '../src/tasks/tasks.service';
import { User, UserRole } from '../src/users/user.entity';
import { UsersService } from '../src/users/users.service';

describe('GET / con AppModule', () => {
  let app: INestApplication;
  const secret = randomBytes(32).toString('hex');
  const jwt = new JwtService({ secret });
  const customer = Object.assign(new User(), {
    id: 1, role: UserRole.CUSTOMER, isActive: true, sessionVersion: '1',
    sessionGeneration: 'b94a072d-65d8-4304-8a14-788b4e623fa9',
    email: 'customer@example.invalid', password: 'hash-ficticio',
  });
  const admin = Object.assign(new User(), customer, {
    id: 2, role: UserRole.ADMIN, email: 'admin@example.invalid',
  });
  const users = new Map([[customer.id, customer], [admin.id, admin]]);
  const maintenance = jest.fn().mockResolvedValue(false);

  function token(user: User, expiresIn = 60) {
    return jwt.sign({ sub: user.id, sb: createSessionBinding(user, secret) }, { expiresIn });
  }

  beforeAll(async () => {
    // Mantener el registro real de rutas, guards globales y estrategia JWT.
    // No inicializar PostgreSQL, SMTP, tareas ni cargas de datos de arranque.
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService).useValue(new ConfigService({
        JWT_SECRET: secret, JWT_EXPIRATION: '1h', DATABASE_URL: 'postgres://example.invalid/test',
      }))
      .overrideProvider(DataSource).useValue({
        options: { type: 'postgres' }, entityMetadatas: [], manager: {}, getRepository: () => ({}),
      })
      .overrideProvider(MailService).useValue({})
      .overrideProvider(TasksService).useValue({})
      .overrideProvider(LocationsService).useValue({})
      .overrideProvider(SubdivisionsService).useValue({})
      .overrideProvider(SettingsService).useValue({ getMaintenanceMode: maintenance })
      .overrideProvider(UsersService).useValue({ findById: async (id: number) => users.get(id) })
      .compile();

    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => { await app?.close(); });

  it('rechaza acceso sin credenciales', async () => {
    await request(app.getHttpServer()).get('/').expect(401);
  });

  it.each([
    ['inválido', () => 'invalid.jwt'],
    ['vencido', () => token(customer, -60)],
    ['revocado', () => token({ ...customer, password: 'hash-anterior' })],
  ] as const)('rechaza JWT %s', async (_, credential) => {
    await request(app.getHttpServer()).get('/')
      .set('Authorization', 'Bearer ' + credential()).expect(401);
  });

  it('rechaza una sesión de usuario desactivado', async () => {
    const credential = token(customer);
    users.set(customer.id, { ...customer, isActive: false });
    try {
      await request(app.getHttpServer()).get('/')
        .set('Authorization', 'Bearer ' + credential).expect(401);
    } finally {
      users.set(customer.id, customer);
    }
  });

  it.each([customer, admin])('valida la sesión de $role sin revelar datos', async user => {
    maintenance.mockClear();
    await request(app.getHttpServer()).get('/')
      .set('Authorization', 'Bearer ' + token(user))
      .expect(200)
      .expect('Hello World!');
    expect(maintenance).toHaveBeenCalled();
  });
});
