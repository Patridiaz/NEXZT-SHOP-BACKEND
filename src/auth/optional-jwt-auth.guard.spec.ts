import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { CartController } from '../cart/cart.controller';
import { CartService } from '../cart/cart.service';
import { ExcelService } from '../excel/excel.service';
import { OrdersController } from '../orders/orders.controller';
import { OrdersService } from '../orders/orders.service';
import { PaymentController } from '../payment/payment.controller';
import { PaymentService } from '../payment/payment.service';
import { ProductController } from '../products/products.controller';
import { ProductService } from '../products/products.service';
import { User, UserRole } from '../users/user.entity';
import { UsersService } from '../users/users.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { JwtStrategy } from './jwt.strategy';
import { createSessionBinding } from './session-binding';

describe('JWT opcional en operaciones transaccionales', () => {
  let app: INestApplication;
  const secret = randomBytes(32).toString('hex');
  const jwt = new JwtService({ secret });
  const user = {
    id: 7, role: UserRole.ADMIN, isActive: true, sessionVersion: '1',
    sessionGeneration: 'b94a072d-65d8-4304-8a14-788b4e623fa9',
    email: 'test@example.invalid', password: 'hash-ficticio',
  } as User;
  const claims = { sub: user.id, sb: createSessionBinding(user, secret) };
  const valid = jwt.sign(claims);
  const users = { findById: jest.fn().mockResolvedValue(user) };
  const product = { id: 5, stock: 8, maxStock: 3, costPrice: 2 };
  const cart = {
    getCart: jest.fn().mockResolvedValue([]),
    addItem: jest.fn().mockResolvedValue({ id: 1, quantity: 1, product }),
  };
  const orders = { createOrder: jest.fn().mockResolvedValue({ id: 9 }) };
  const payments = { createPayment: jest.fn().mockResolvedValue({}) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CartController, OrdersController, PaymentController, ProductController],
      providers: [
        JwtAuthGuard, JwtStrategy,
        { provide: ConfigService, useValue: new ConfigService({ JWT_SECRET: secret }) },
        { provide: UsersService, useValue: users },
        { provide: CartService, useValue: cart },
        { provide: OrdersService, useValue: orders },
        { provide: PaymentService, useValue: payments },
        { provide: ProductService, useValue: { findOne: async () => product } },
        { provide: ExcelService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalGuards(module.get(JwtAuthGuard));
    await app.listen(0, '127.0.0.1');
  });

  beforeEach(() => { jest.clearAllMocks(); });
  afterAll(async () => { await app?.close(); });

  function transactions() {
    const http = request(app.getHttpServer());
    return [
      http.get('/cart'),
      http.post('/cart/add').send({ productId: 5, quantity: 1 }),
      http.post('/orders').send({}),
      http.post('/payments/create/9').send({ guestAccessToken: 'a'.repeat(64) }),
    ];
  }

  it.each([false, true])('preserva la identidad en carrito, pedido y pago (autenticado=%s)', async authenticated => {
    const results = await Promise.all(transactions().map(req =>
      authenticated ? req.set('Authorization', 'Bearer ' + valid) : req,
    ));
    expect(results.map(res => res.status)).toEqual([200, 200, 201, 200]);
    const id = authenticated ? user.id : undefined;
    const guest = authenticated ? undefined : expect.any(String);
    expect(cart.getCart).toHaveBeenCalledWith(id, guest);
    expect(cart.addItem).toHaveBeenCalledWith(expect.objectContaining({ userId: id, guestCartId: guest }));
    expect(orders.createOrder).toHaveBeenCalledWith({}, id);
    expect(payments.createPayment).toHaveBeenCalledWith(9, id, 'a'.repeat(64));
  });

  it.each([
    ['firma incorrecta', 'Bearer ' + jwt.sign(claims, { secret: randomBytes(32) })],
    ['vencido', 'Bearer ' + jwt.sign(claims, { expiresIn: -1 })],
    ['revocado', 'Bearer ' + jwt.sign({ ...claims, sb: '0'.repeat(64) })],
    ['usuario inactivo', 'Bearer ' + valid],
    ['JWT ilegible', 'Bearer invalido'],
    ['esquema incorrecto', 'Basic invalido'],
    ['vacío', ''],
    ['texto sobrante', 'Bearer ' + valid + ' extra'],
    ['duplicado', ['Bearer ' + valid, 'Bearer invalido']],
  ] as const)('rechaza %s sin llegar a los servicios', async (reason, header) => {
    if (reason === 'usuario inactivo') users.findById.mockResolvedValue({ ...user, isActive: false });
    try {
      for (const req of transactions()) {
        const res = await req.set({ Authorization: typeof header === 'string' ? header : [...header] });
        expect(res.status).toBe(401);
        expect(res.headers['set-cookie']).toBeUndefined();
      }
      for (const operation of [cart.getCart, cart.addItem, orders.createOrder, payments.createPayment]) {
        expect(operation).not.toHaveBeenCalled();
      }
    } finally {
      users.findById.mockResolvedValue(user);
    }
  });

  it('mantiene la proyección pública y la vista administrativa en el catálogo', async () => {
    const http = request(app.getHttpServer());
    const publicView = await http.get('/products/5').set('Authorization', 'Bearer invalido').expect(200);
    expect(publicView.body.stock).toBe(3);
    expect(publicView.body.costPrice).toBeUndefined();
    const admin = await http.get('/products/5').set('Authorization', 'Bearer ' + valid).expect(200);
    expect(admin.body).toEqual(product);
  });
});
