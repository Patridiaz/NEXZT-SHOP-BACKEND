import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { JwtStrategy } from '../src/auth/jwt.strategy';
import { SensitiveDataInterceptor } from '../src/common/interceptors/sensitive-data.interceptor';
import { UserSessionVersion1797383651800 } from '../src/db/migrations/1797383651800-UserSessionVersion';
import { MailService } from '../src/mail/mail.service';
import { Order } from '../src/orders/order.entity';
import { PaymentService } from '../src/payment/payment.service';
import { SettingsService } from '../src/settings/settings.service';
import { User, UserRole } from '../src/users/user.entity';
import { UsersService } from '../src/users/users.service';
import { UsersController } from '../src/users/users.controller';

// Solo clúster desechable en loopback con las ocho migraciones de rc4.
const integration = process.env.NEXTZ_SESSION_TEST === 'true' ? describe : describe.skip;

integration('Versiones de sesión en PostgreSQL 17', () => {
  let api: INestApplication;
  let owner: DataSource;
  let db: DataSource;
  let users: UsersService;
  const secret = randomBytes(32).toString('hex');
  const jwt = new JwtService({ secret, signOptions: { expiresIn: '10m' } });
  const password = randomBytes(20).toString('hex');
  const resetMail = jest.fn().mockResolvedValue(undefined);
  const email = () => randomUUID() + '@example.invalid';
  const table = 'public."user"';
  let legacyId: number;

  beforeAll(async () => {
    const port = Number(process.env.NEXTZ_SESSION_PORT);
    if (process.env.NODE_ENV !== 'test' || !Number.isInteger(port) || port < 1024 ||
        port > 65535 || port === 5432 || !process.env.NEXTZ_TEST_MIGRATOR_PASSWORD ||
        !process.env.NEXTZ_TEST_APP_PASSWORD) throw new Error('Se requiere PostgreSQL aislado');

    const options = {
      type: 'postgres' as const, host: '127.0.0.1', port, database: 'nextz_session_test',
      synchronize: false, migrationsRun: false, entities: [User],
    };
    owner = await new DataSource({
      ...options, username: 'nextz_migrator', password: process.env.NEXTZ_TEST_MIGRATOR_PASSWORD,
      migrations: [UserSessionVersion1797383651800],
    }).initialize();
    const [identity] = await owner.query(`
      SELECT current_database() AS db, current_user AS role,
        current_setting('server_version_num')::int / 10000 AS major,
        pg_get_userbyid(relowner) AS owner
      FROM pg_class WHERE oid = 'public."user"'::regclass
    `);
    expect(identity).toEqual({
      db: 'nextz_session_test', role: 'nextz_migrator', owner: 'nextz_migrator', major: 17,
    });
    const [{ id }] = await owner.query(
      'INSERT INTO public."user" (name,email,password) VALUES ($1,$2,$3) RETURNING id',
      ['Legacy', email(), 'hash-ficticio'],
    );
    legacyId = id;
    await owner.query('INSERT INTO public."user" (name,email,password) VALUES ($1,$2,$3)',
      ['Legacy 2', email(), 'hash-ficticio']);
    await owner.runMigrations();

    db = await new DataSource({
      ...options, username: 'nextz_app', password: process.env.NEXTZ_TEST_APP_PASSWORD,
    }).initialize();
    const module = await Test.createTestingModule({
      controllers: [AppController, AuthController, UsersController],
      providers: [
        AppService, AuthService, UsersService, JwtStrategy, JwtAuthGuard,
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: new ConfigService({ JWT_SECRET: secret }) },
        { provide: getRepositoryToken(User), useValue: db.getRepository(User) },
        { provide: getRepositoryToken(Order), useValue: {} },
        { provide: PaymentService, useValue: {} },
        { provide: SettingsService, useValue: { getMaintenanceMode: async () => false } },
        { provide: MailService, useValue: {
          sendWelcomeEmail: async () => undefined, sendResetPasswordEmail: resetMail,
        } },
      ],
    }).compile();
    users = module.get(UsersService);
    api = module.createNestApplication();
    api.useGlobalGuards(module.get(JwtAuthGuard));
    api.useGlobalInterceptors(new SensitiveDataInterceptor());
    await api.listen(0, '127.0.0.1');
  }, 30000);

  afterAll(async () => {
    await api?.close();
    if (db?.isInitialized) await db.destroy();
    if (owner?.isInitialized) await owner.destroy();
  });

  const http = () => request(api.getHttpServer());
  async function login(address: string, pass = password): Promise<string> {
    const { body } = await http().post('/auth/login').send({ email: address, password: pass }).expect(201);
    expect(body.user).not.toHaveProperty('sessionVersion');
    expect(body.user).not.toHaveProperty('sessionGeneration');
    expect(body.user).not.toHaveProperty('password');
    expect(jwt.verify(body.access_token)).not.toHaveProperty('sessionVersion');
    expect(jwt.verify(body.access_token)).not.toHaveProperty('sessionGeneration');
    return body.access_token;
  }
  const check = (token: string, status: number) =>
    http().get('/').set('Authorization', 'Bearer ' + token).expect(status);
  const version = async (id: number) => (await users.findById(id))!.sessionVersion;
  const customer = () => users.create('Test', email(), password);

  it('inicializa filas anteriores y opera con nextz_app sin DDL', async () => {
    expect(await version(legacyId)).toBe('1');
    const [rights] = await db.query(`
      SELECT current_user AS role, has_schema_privilege('public','CREATE') AS ddl,
        pg_has_role(current_user,'nextz_migrator','MEMBER') AS owner
    `);
    expect(rights).toEqual({ role: 'nextz_app', ddl: false, owner: false });
    await expect(db.query('ALTER TABLE public."user" ADD COLUMN forbidden int'))
      .rejects.toMatchObject({ code: '42501' });
  });

  it('rechaza un JWT rc4 correctamente firmado y un JWT sin vínculo', async () => {
    const u = await customer();
    const sb = createHmac('sha256', secret).update('nextz-session-v1:')
      .update(JSON.stringify([u.id, u.password, u.email, u.role])).digest('hex');
    await check(jwt.sign({ sub: u.id, sb }), 401);
    await check(jwt.sign({ sub: u.id }), 401);
    await check(await login(u.email), 200);
  });

  it('revoca al desactivar y no revive al reactivar', async () => {
    const u = await customer();
    const original = await login(u.email);
    await check(original, 200);
    await users.update(u.id, { isActive: false });
    await check(original, 401);
    await users.update(u.id, { isActive: true });
    await check(original, 401);
    expect(await version(u.id)).toBe('3');
    await check(await login(u.email), 200);
  });

  it.each(['email', 'role'])('revoca también al revertir %s', async field => {
    await users.create('Admin', email(), password, UserRole.ADMIN);
    const u = await customer();
    const first = await login(u.email);
    const changed = await users.update(u.id, field === 'email'
      ? { email: email() } : { role: UserRole.ADMIN });
    await check(first, 401);
    const second = await login(changed!.email);
    await users.update(u.id, { email: u.email, role: u.role });
    await check(first, 401);
    await check(second, 401);
    expect(await version(u.id)).toBe('3');
  });

  it('invalida por contraseña administrativa y por recuperación, no por solicitarla', async () => {
    const u = await customer();
    const first = await login(u.email);
    const replacement = randomBytes(20).toString('hex');
    await users.update(u.id, { password: replacement });
    await check(first, 401);
    const second = await login(u.email, replacement);
    await http().post('/auth/forgot-password').send({ email: u.email }).expect(201);
    await check(second, 200);
    const token = resetMail.mock.calls[0][2];
    await http().post('/auth/reset-password').send({ token, newPassword: password }).expect(201);
    await check(second, 401);
    await check(first, 401);
    await check(await login(u.email), 200);
    expect(await version(u.id)).toBe('3');
    await http().post('/auth/reset-password').send({ token, newPassword: password }).expect(400);
  });

  it('ignora cambios de perfil, asignaciones idénticas y escrituras del contador', async () => {
    const u = await customer();
    const token = await login(u.email);
    await users.update(u.id, { name: 'Otro', email: u.email, role: u.role });
    await db.query(`UPDATE ${table} SET "sessionVersion" = 99 WHERE id = $1`, [u.id]);
    expect(await version(u.id)).toBe('1');
    await check(token, 200);
  });

  it('SQL directo incrementa una sola vez por fila y no permite retrocesos', async () => {
    const u = await customer();
    const token = await login(u.email);
    await db.query(`UPDATE ${table} SET email = $1, role = 'admin' WHERE id = $2`, [email(), u.id]);
    expect(await version(u.id)).toBe('2');
    await check(token, 401);
    await db.query(`UPDATE ${table} SET email = $1, role = 'customer', "sessionVersion" = 1 WHERE id = $2`, [u.email, u.id]);
    expect(await version(u.id)).toBe('3');
    await check(token, 401);
  });

  it('serializa cambios simultáneos sin perder incrementos', async () => {
    const u = await customer();
    const token = await login(u.email);
    const updates = await Promise.all(Array.from({ length: 8 }, () =>
      db.query(`UPDATE ${table} SET "isActive" = NOT "isActive" WHERE id = $1 RETURNING "sessionVersion"`, [u.id]),
    ));
    expect(updates.map(([rows]) => Number(rows[0].sessionVersion)).sort((a, b) => a - b))
      .toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(await version(u.id)).toBe('9');
    await check(token, 401);
    await check(await login(u.email), 200);
  });

  it('no filtra el contador en registro, administración ni consultas ordinarias', async () => {
    const { body } = await http().post('/auth/register').send({ name: 'Test', email: email(), password }).expect(201);
    expect(body).not.toHaveProperty('sessionVersion');
    expect(body).not.toHaveProperty('sessionGeneration');
    const stored = await db.getRepository(User).findOneByOrFail({ id: body.id });
    expect(stored.sessionVersion).toBeUndefined();
    expect(stored.sessionGeneration).toBeUndefined();
    const admin = await users.create('Admin', email(), password, UserRole.ADMIN);
    const response = await http().get('/users').set('Authorization', 'Bearer ' + await login(admin.email)).expect(200);
    expect(JSON.stringify(response.body)).not.toContain('sessionVersion');
    expect(JSON.stringify(response.body)).not.toContain('sessionGeneration');
  });
  it('asigna generaciones independientes al migrar y al reaplicar', async () => {
    const runner = owner.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const migration = new UserSessionVersion1797383651800();
      const existing = await runner.query('SELECT id, "sessionGeneration" FROM public."user" ORDER BY id');
      expect(existing.length).toBeGreaterThanOrEqual(2);
      const ids = existing.map((u: User) => u.id);
      const generations = existing.map((u: User) => u.sessionGeneration);
      expect(new Set(generations).size).toBe(ids.length);
      await migration.down(runner);
      expect(await runner.hasColumn('public.user', 'sessionGeneration')).toBe(false);
      expect(await runner.hasColumn('public.user', 'sessionVersion')).toBe(false);
      await migration.up(runner);
      const restored = await runner.query('SELECT id, "sessionGeneration" FROM public."user" ORDER BY id');
      expect(restored.map((u: User) => u.id)).toEqual(ids);
      const fresh = restored.map((u: User) => u.sessionGeneration);
      expect(new Set([...generations, ...fresh]).size).toBe(ids.length * 2);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('rechaza el JWT tras DELETE e INSERT idéntico aun copiando ambos atributos', async () => {
    const u = await customer();
    const old = await users.findById(u.id);
    const jwtBefore = await login(u.email);
    await check(jwtBefore, 200);
    await db.query('DELETE FROM public."user" WHERE id=$1', [u.id]);
    await check(jwtBefore, 401);
    await db.query(`
      INSERT INTO public."user"
        (id, name, email, password, role, "isActive", "sessionGeneration", "sessionVersion")
      VALUES ($1,$2,$3,$4,$5,true,$6,1)
    `, [u.id, u.name, u.email, old!.password, u.role, old!.sessionGeneration]);
    const recreated = await users.findById(u.id);
    expect(recreated!.sessionGeneration).not.toBe(old!.sessionGeneration);
    expect(recreated!.sessionVersion).toBe(old!.sessionVersion);
    await check(jwtBefore, 401);
    const jwtAfter = await login(u.email);
    await check(jwtAfter, 200);
    await db.query('UPDATE public."user" SET "sessionGeneration"=$1 WHERE id=$2',
      [old!.sessionGeneration, u.id]);
    await db.query(`
      INSERT INTO public."user" (name,email,password,"sessionGeneration") VALUES ($1,$2,$3,$4)
      ON CONFLICT (email) DO UPDATE SET "sessionGeneration"=$4, "sessionVersion"=88
    `, [u.name, u.email, old!.password, old!.sessionGeneration]);
    expect((await users.findById(u.id))!.sessionGeneration).toBe(recreated!.sessionGeneration);
    await check(jwtBefore, 401);
    await check(jwtAfter, 200);
  });

  it('impide trasladar otra cuenta a un id liberado incluso con UPDATE general', async () => {
    const u = await customer();
    const token = await login(u.email);
    await db.query('DELETE FROM public."user" WHERE id=$1', [u.id]);
    const other = await customer();
    await expect(db.query('UPDATE public."user" SET id=$1 WHERE id=$2', [u.id, other.id]))
      .rejects.toMatchObject({ code: '23514' });
    await expect(db.query(`
      INSERT INTO public."user" (name,email,password) VALUES ('Test',$1,'placeholder')
      ON CONFLICT (email) DO UPDATE SET id=$2
    `, [other.email, u.id])).rejects.toMatchObject({ code: '23514' });
    expect(await users.findById(u.id)).toBeNull();
    await check(token, 401);
    await check(await login(other.email), 200);
  });

  it('verifica propietario, ejecución y separación de privilegios', async () => {
    const [acl] = await db.query(`
      SELECT pg_get_userbyid(proowner) AS owner, prosecdef, proconfig,
        has_function_privilege(oid, 'EXECUTE') AS execute,
        has_table_privilege('public."user"', 'TRUNCATE,TRIGGER') AS dangerous,
        EXISTS (SELECT FROM aclexplode(coalesce(proacl, acldefault('f',proowner)))
          WHERE grantee = 0 AND privilege_type = 'EXECUTE') AS public_exec
      FROM pg_proc WHERE oid = 'public.nextz_user_session_version()'::regprocedure
    `);
    expect(acl).toEqual({ owner: 'nextz_migrator', prosecdef: false,
      proconfig: ['search_path=pg_catalog'], execute: false, dangerous: false, public_exec: false });
    for (const sql of [
      'DROP TRIGGER nextz_user_session_version ON public."user"',
      'ALTER TRIGGER nextz_user_session_version ON public."user" RENAME TO changed',
      'ALTER TABLE public."user" DISABLE TRIGGER nextz_user_session_version',
      'ALTER FUNCTION public.nextz_user_session_version() SECURITY DEFINER',
      "SET LOCAL session_replication_role = replica",
    ]) {
      await expect(db.transaction(async manager => {
        await manager.query(sql);
        throw new Error('Privilegio inesperado');
      })).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('controla INSERT, UPSERT y asignaciones arbitrarias', async () => {
    const address = email();
    const upsert = (name: string, hash: string) => db.query(`
      INSERT INTO public."user" (name,email,password,"sessionVersion") VALUES ($1,$2,$3,999)
      ON CONFLICT (email) DO UPDATE SET name = excluded.name,
        password = excluded.password, "sessionVersion" = excluded."sessionVersion"
      RETURNING id, "sessionVersion"
    `, [name, address, hash]);
    const [row] = await upsert('A', 'hash-a');
    expect(row.sessionVersion).toBe('1');
    await upsert('B', 'hash-a');
    expect(await version(row.id)).toBe('1');
    await upsert('B', 'hash-b');
    expect(await version(row.id)).toBe('2');
    for (const value of [null, -1, 0, 1, 900]) {
      await db.query('UPDATE public."user" SET "sessionVersion"=$1 WHERE id=$2', [value, row.id]);
      expect(await version(row.id)).toBe('2');
    }
  });

  it.each(['password', 'email', 'role', 'active'])('no mezcla versiones al firmar tras cambiar %s', async field => {
    const u = await customer();
    const auth = api.get(AuthService);
    const validated = await auth.validateUser(u.email, password);
    if (!validated) throw new Error('Credenciales de prueba inválidas');
    if (field === 'active') {
      await users.update(u.id, { isActive: false });
      await users.update(u.id, { isActive: true });
    } else {
      await users.update(u.id, field === 'password' ? { password: randomBytes(20).toString('hex') }
        : field === 'email' ? { email: email() } : { role: UserRole.ADMIN });
    }
    const stale = await auth.login(validated);
    expect(stale.user.email).toBe(u.email);
    expect(stale.user.role).toBe(u.role);
    await check(stale.access_token, 401);
    if (field === 'password') expect(await auth.validateUser(u.email, password)).toBeNull();
  });
});
