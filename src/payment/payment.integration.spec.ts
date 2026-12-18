import { SaleReturnsService } from '../orders/sale-returns.service';
import { CreateSaleReturnDto } from '../orders/dto/create-sale-return.dto';
import { Workbook } from 'exceljs';
import 'reflect-metadata';
import axios from 'axios';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { PaymentService } from './payment.service';
import { PaymentAccessService } from './payment-access.service';
import { PaymentTransaction } from './PaymentTransaction.entity';
import { Order, DeliveryStatus } from '../orders/order.entity';
import { OrdersService } from '../orders/orders.service';
import { User, UserRole } from '../users/user.entity';
import { CreatePosOrderDto } from '../orders/dto/create-order.dto';
import { TasksService } from '../tasks/tasks.service';
import { Region } from '../locations/region.entity';
import { Commune } from '../locations/commune.entity';
import { CreditNote } from '../orders/credit-note.entity';
import { Product } from '../products/product.entity';
import { ProductService } from '../products/products.service';
import { Kardex } from '../kardex/kardex.entity';
import { KardexService } from '../kardex/kardex.service';
import { Brand } from '../brands/brand.entity';
import { Edition } from '../editions/edition.entity';
import { Game } from '../games/game.entity';
import { Rarity } from '../rarities/rarity.entity';
import { Subdivision } from '../subdivisions/subdivision.entity';

const enabled =
  process.env.NEXTZ_PAYMENT_TEST === 'true';

const integration = enabled ? describe : describe.skip;

integration('Integracion de pagos PostgreSQL', () => {
  let db: DataSource;
  let service: PaymentService;
  let ordersService: OrdersService;
  let tasksService: TasksService;
  let products: ProductService;
  let kardex: KardexService;

  const runId = randomUUID();
  const mail = {
    sendOrderPaidEmail: jest.fn(async () => undefined),
    sendOrderCancelledEmail: jest.fn(async () => undefined),
    sendOrderStatusUpdateEmail: jest.fn(async () => undefined),
  };

  const alerts = {
    checkAndAlert: jest.fn(async () => undefined),
  };

  const responses = new Map<string, any>();

  const guestToken = 'a'.repeat(64);
  const originalEnv = { ...process.env };

  let flowPost: jest.SpyInstance;


  beforeAll(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_DATABASE !== 'nextz_payment_test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.NEXTZ_PAYMENT_TEST_PORT !== '55473' ||
      !process.env.NEXTZ_TEST_MIGRATOR_PASSWORD
    ) {
      throw new Error('Base de pruebas no autorizada');
    }

    db = new DataSource({
      type: 'postgres',
      host: '127.0.0.1',
      port: Number(process.env.NEXTZ_PAYMENT_TEST_PORT),
      username: 'nextz_migrator',
      password: process.env.NEXTZ_TEST_MIGRATOR_PASSWORD,
      database: 'nextz_payment_test',
      entities: ['src/**/*.entity.ts'],
      synchronize: false,
      migrationsRun: false,
      dropSchema: false,
      logging: false,
    });

    await db.initialize();

    kardex = new KardexService(
      db.getRepository(Kardex),
      db.getRepository(Product),
      db,
    );

    products = new ProductService(
      db.getRepository(Product),
      db.getRepository(Brand),
      db.getRepository(Edition),
      db.getRepository(Game),
      db.getRepository(Rarity),
      db.getRepository(Subdivision),
      kardex,
      alerts as any,
      db.manager,
    );

    process.env.FRONTEND_URL = 'https://qa.nextz.cl';
    process.env.FRONTEND_SUCCESS_URL = 'https://qa.nextz.cl/checkout/success';
    process.env.FLOW_BASE_URL =
      'https://sandbox.flow.cl/api';

    process.env.FLOW_API_KEY = 'fake-api-key';
    process.env.FLOW_SECRET_KEY = 'fake-secret-key';

    process.env.FLOW_CONFIRM_URL =
      'https://api-qa.nextz.cl/payments/confirm';

    process.env.FLOW_RETURN_URL =
      'https://api-qa.nextz.cl/payments/return';

    flowPost = jest.spyOn(axios, 'post');

    service = new PaymentService(
      db.getRepository(PaymentTransaction),
      db.getRepository(Order),
      products,
      mail as any,
      new PaymentAccessService(),
    );

    ordersService = new OrdersService(
      db.getRepository(Order),
      {} as any,
      db.manager,
      db.getRepository(Region),
      db.getRepository(Commune),
      db.getRepository(CreditNote),
      mail as any,
      alerts as any,
    );

    tasksService = new TasksService(
      db.getRepository(Order),
      alerts as any,
      service,
    );

    jest.spyOn(service, 'getPaymentDetails')
      .mockImplementation(async token => {
        const response = responses.get(token);

        if (!response) {
          throw new Error('Respuesta simulada inexistente');
        }

        return { ...response };
      });
  }, 30000);

  afterAll(async () => {
    jest.restoreAllMocks();
    process.env = originalEnv;


    if (db?.isInitialized) {
      await db.destroy();
    }
  });

  beforeEach(() => {
    flowPost.mockReset();

    flowPost.mockImplementation(async () => ({
      data: {
        token: `test-${randomUUID()}`,
        url: 'https://sandbox.flow.cl/app/web/pay.php',
        flowOrder: 3000000 + Math.floor(
          Math.random() * 100000000,
        ),
      },
    }));


    mail.sendOrderPaidEmail.mockClear();
    mail.sendOrderCancelledEmail.mockClear();
    mail.sendOrderStatusUpdateEmail.mockClear();
    alerts.checkAndAlert.mockClear();
  });

  async function fixture(stock = 10, quantity = 3) {
    const key = randomUUID();
    const code = `TEST-${key}`;
    const token = `test-${key}`;

    return db.transaction(async manager => {
      const [brand] = await manager.query(
        'INSERT INTO brands (name) VALUES ($1) RETURNING id',
        [`TEST-${runId}-${key}`],
      );

      const [product] = await manager.query(
        `INSERT INTO products
         (code, name, price, "costPrice", stock, "brandId")
         VALUES ($1, $2, 1000, 500, $3, $4)
         RETURNING id`,
        [code, code, stock, brand.id],
      );

      const total = quantity * 1000;

      const [order] = await manager.query(
        `INSERT INTO "order"
         ("orderCode", total, "guestEmail", "expiresAt")
         VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes')
         RETURNING id`,
        [code, total, 'test@example.invalid'],
      );

      await manager.query(
        `INSERT INTO order_item
         ("orderId", "productId", quantity, price)
         VALUES ($1, $2, $3, 1000)`,
        [order.id, product.id, quantity],
      );

      const commerceOrder = `order-${order.id}-${key}`;
      const flowOrder = String(1000000 + order.id);

      const [payment] = await manager.query(
        `INSERT INTO payment_transaction
         ("orderId", status, amount, token,
          "commerceOrder", "flowOrder", currency,
          "attemptState")
         VALUES
         ($1, 'PENDIENTE', $2, $3, $4, $5, 'CLP', 'ACTIVE')
         RETURNING id`,
        [order.id, total, token, commerceOrder, flowOrder],
      );

      responses.set(token, {
        status: 2,
        amount: total,
        currency: 'CLP',
        commerceOrder,
        flowOrder: Number(flowOrder),
      });

      return {
        code,
        token,
        orderId: order.id,
        productId: product.id,
        paymentId: payment.id,
      };
    });
  }

  async function snapshot(f: Awaited<ReturnType<typeof fixture>>) {
    const [product] = await db.query(
      'SELECT stock FROM products WHERE id = $1',
      [f.productId],
    );

    const [order] = await db.query(
      'SELECT status FROM "order" WHERE id = $1',
      [f.orderId],
    );

    const [payment] = await db.query(
      `SELECT status, "attemptState", "requiresReview"
       FROM payment_transaction WHERE id = $1`,
      [f.paymentId],
    );

    const movements = await db.query(
      `SELECT quantity, "previousStock", "newStock"
       FROM kardex WHERE product_id = $1`,
      [f.productId],
    );

    return { product, order, payment, movements };
  }

  it('procesa un pago y descuenta inventario', async () => {
    const f = await fixture();

    const result = await service.confirmPayment({
      token: f.token,
    });

    expect(result.state).toBe('processed');

    const s = await snapshot(f);

    expect(s.order.status).toBe('PAGADO');
    expect(s.product.stock).toBe(7);
    expect(s.payment.attemptState).toBe('PROCESSED');
    expect(s.movements).toHaveLength(1);

    expect(s.movements[0]).toMatchObject({
      quantity: 3,
      previousStock: 10,
      newStock: 7,
    });

    expect(mail.sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });

  it('no duplica el descuento al repetir un pago', async () => {
    const f = await fixture();

    await service.confirmPayment({ token: f.token });
    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(mail.sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });

  it('procesa notificaciones simultaneas una sola vez', async () => {
    const f = await fixture();

    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.confirmPayment({ token: f.token }),
      ),
    );

    const s = await snapshot(f);

    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(s.payment.attemptState).toBe('PROCESSED');
    expect(mail.sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });

  it('detecta un monto incorrecto', async () => {
    const f = await fixture();

    responses.get(f.token).amount = 1;

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
    expect(s.payment.requiresReview).toBe(true);
    expect(s.order.status).toBe('PENDIENTE');
  });

  it('detecta una moneda incorrecta', async () => {
    const f = await fixture();

    responses.get(f.token).currency = 'USD';

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.payment.requiresReview).toBe(true);
    expect(s.movements).toHaveLength(0);
  });

  it('detecta una referencia comercial incorrecta', async () => {
    const f = await fixture();

    responses.get(f.token).commerceOrder = 'incorrecto';

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.payment.requiresReview).toBe(true);
    expect(s.movements).toHaveLength(0);
  });

  it('conserva un pago pendiente sin descontar stock', async () => {
    const f = await fixture();

    responses.get(f.token).status = 1;

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.order.status).toBe('PENDIENTE');
    expect(s.payment.attemptState).toBe('ACTIVE');
    expect(s.movements).toHaveLength(0);
  });

  it('procesa un pago rechazado sin modificar stock', async () => {
    const f = await fixture();

    responses.get(f.token).status = 3;

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.payment.attemptState).toBe('FAILED');
    expect(s.movements).toHaveLength(0);
  });

  it('registra un pago sin stock suficiente para revision', async () => {
    const f = await fixture(2, 3);

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(2);
    expect(s.payment.status).toBe('PAGADO');
    expect(s.payment.requiresReview).toBe(true);
    expect(s.payment.attemptState).toBe('REVIEW');
    expect(s.order.status).toBe('PENDIENTE');
    expect(s.movements).toHaveLength(0);
  });

  it('registra un pago recibido para una orden cancelada', async () => {
    const f = await fixture();

    await db.query(
      `UPDATE "order" SET status = 'CANCELADO'
       WHERE id = $1`,
      [f.orderId],
    );

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.payment.requiresReview).toBe(true);
    expect(s.payment.status).toBe('PAGADO');
    expect(s.order.status).toBe('CANCELADO');
    expect(s.movements).toHaveLength(0);
  });

  it('revierte descuentos parciales de varios productos', async () => {
    const f = await fixture(10, 3);

    const [second] = await db.query(
      `INSERT INTO products
       (code, name, price, "costPrice", stock, "brandId")
       SELECT $1, $1, 1000, 500, 1, "brandId"
       FROM products WHERE id = $2
       RETURNING id`,
      [`TEST-${randomUUID()}`, f.productId],
    );

    await db.query(
      `INSERT INTO order_item
       ("orderId", "productId", quantity, price)
       VALUES ($1, $2, 3, 1000)`,
      [f.orderId, second.id],
    );

    await db.query(
      'UPDATE "order" SET total = 6000 WHERE id = $1',
      [f.orderId],
    );

    await db.query(
      'UPDATE payment_transaction SET amount = 6000 WHERE id = $1',
      [f.paymentId],
    );

    responses.get(f.token).amount = 6000;

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    const [secondProduct] = await db.query(
      'SELECT stock FROM products WHERE id = $1',
      [second.id],
    );

    const movements = await db.query(
      'SELECT id FROM kardex WHERE product_id = $1',
      [second.id],
    );

    expect(s.product.stock).toBe(10);
    expect(secondProduct.stock).toBe(1);
    expect(s.movements).toHaveLength(0);
    expect(movements).toHaveLength(0);
    expect(s.payment.attemptState).toBe('REVIEW');
    expect(s.payment.status).toBe('PAGADO');
    expect(s.order.status).toBe('PENDIENTE');
    expect(mail.sendOrderPaidEmail).not.toHaveBeenCalled();
  });

  it('recupera un pago cuyo token no fue almacenado', async () => {
    const f = await fixture();

    await db.query(
      `UPDATE payment_transaction
       SET token = NULL,
           "flowOrder" = NULL,
           "attemptState" = 'UNKNOWN',
           "requiresReview" = true
       WHERE id = $1`,
      [f.paymentId],
    );

    const result = await service.confirmPayment({
      token: f.token,
    });

    const s = await snapshot(f);

    const [payment] = await db.query(
      `SELECT token, "flowOrder"
       FROM payment_transaction WHERE id = $1`,
      [f.paymentId],
    );

    expect(result.state).toBe('processed');
    expect(payment.token).toBe(f.token);
    expect(payment.flowOrder).toBe(
      String(responses.get(f.token).flowOrder),
    );
    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(s.payment.requiresReview).toBe(false);
  });

  it('conserva el pago ante una interrupcion de Flow', async () => {
    const f = await fixture();

    responses.delete(f.token);

    await expect(
      service.confirmPayment({ token: f.token }),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.order.status).toBe('PENDIENTE');
    expect(s.payment.attemptState).toBe('ACTIVE');
    expect(s.movements).toHaveLength(0);
    expect(mail.sendOrderPaidEmail).not.toHaveBeenCalled();
  });

  it('no revierte un pago procesado ante un estado pendiente', async () => {
    const f = await fixture();

    await service.confirmPayment({ token: f.token });

    responses.get(f.token).status = 1;

    await service.confirmPayment({ token: f.token });

    const s = await snapshot(f);

    expect(s.product.stock).toBe(7);
    expect(s.order.status).toBe('PAGADO');
    expect(s.payment.status).toBe('PAGADO');
    expect(s.payment.attemptState).toBe('PROCESSED');
    expect(s.movements).toHaveLength(1);
    expect(mail.sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });

  it('registra un segundo pago sin duplicar inventario', async () => {
    const f = await fixture();

    await service.confirmPayment({ token: f.token });

    const token = `test-${randomUUID()}`;
    const commerceOrder = `order-${f.orderId}-${randomUUID()}`;
    const flowOrder = 2000000 + f.orderId;

    const [second] = await db.query(
      `INSERT INTO payment_transaction
       ("orderId", status, amount, token,
        "commerceOrder", "flowOrder", currency, "attemptState")
       VALUES
       ($1, 'PENDIENTE', 3000, $2, $3, $4, 'CLP', 'ACTIVE')
       RETURNING id`,
      [f.orderId, token, commerceOrder, String(flowOrder)],
    );

    responses.set(token, {
      status: 2,
      amount: 3000,
      currency: 'CLP',
      commerceOrder,
      flowOrder,
    });

    const result = await service.confirmPayment({ token });

    const s = await snapshot(f);

    const [payment] = await db.query(
      `SELECT status, "attemptState", "requiresReview"
       FROM payment_transaction WHERE id = $1`,
      [second.id],
    );

    expect(result.state).toBe('review');
    expect(payment.status).toBe('PAGADO');
    expect(payment.attemptState).toBe('REVIEW');
    expect(payment.requiresReview).toBe(true);
    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(mail.sendOrderPaidEmail).toHaveBeenCalledTimes(1);
  });


  it('cancela un pedido sin aumentar inventario', async () => {
    const f = await fixture();

    await db.query(
      'DELETE FROM payment_transaction WHERE id = $1',
      [f.paymentId],
    );

    const result = await ordersService.cancelOrder(
      f.orderId,
      'Cancelacion de prueba',
      'admin@example.invalid',
    );

    const s = await snapshot(f);

    expect(result.status).toBe('CANCELADO');
    expect(result.creditNote).toBeNull();
    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
    expect(s.order.status).toBe('CANCELADO');

    const notes = await db.getRepository(CreditNote).count({
      where: { order: { id: f.orderId } },
    });

    expect(notes).toBe(0);
  });

  it('rechaza cancelar pedidos con pagos activos', async () => {
    const f = await fixture();

    await expect(
      ordersService.cancelOrder(
        f.orderId,
        'Cancelacion de prueba',
        'admin@example.invalid',
      ),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.order.status).toBe('PENDIENTE');
    expect(s.payment.attemptState).toBe('ACTIVE');
    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('impide cancelar ventas pagadas sin devolucion', async () => {
    const f = await fixture();

    await service.confirmPayment({ token: f.token });

    await expect(
      ordersService.cancelOrder(
        f.orderId,
        'Cancelacion de prueba',
        'admin@example.invalid',
      ),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.order.status).toBe('PAGADO');
    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
  });

  it('expira pedidos sin cancelar pagos activos', async () => {
    const unpaid = await fixture();
    const active = await fixture();

    await db.query(
      'DELETE FROM payment_transaction WHERE id = $1',
      [unpaid.paymentId],
    );

    await db.query(
      `UPDATE "order"
       SET "expiresAt" = NOW() - INTERVAL '1 hour'
       WHERE id IN ($1, $2)`,
      [unpaid.orderId, active.orderId],
    );

    await tasksService.handleExpiredOrders();

    const a = await snapshot(unpaid);
    const b = await snapshot(active);

    expect(a.order.status).toBe('CANCELADO');
    expect(b.order.status).toBe('PENDIENTE');
    expect(b.payment.attemptState).toBe('ACTIVE');
    expect(a.product.stock).toBe(10);
    expect(b.product.stock).toBe(10);
    expect(a.movements).toHaveLength(0);
    expect(b.movements).toHaveLength(0);
  });

  it('impide despachar pedidos pendientes', async () => {
    const f = await fixture();

    await expect(
      ordersService.updateDeliveryStatus(
        f.orderId,
        DeliveryStatus.SHIPPED,
      ),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.order.status).toBe('PENDIENTE');
    expect(s.product.stock).toBe(10);
    expect(mail.sendOrderStatusUpdateEmail)
      .not.toHaveBeenCalled();
  });

  it('permite despachar pedidos pagados', async () => {
    const f = await fixture();

    await service.confirmPayment({ token: f.token });

    await ordersService.updateDeliveryStatus(
      f.orderId,
      DeliveryStatus.SHIPPED,
    );

    const [order] = await db.query(
      `SELECT status, "deliveryStatus"
       FROM "order" WHERE id = $1`,
      [f.orderId],
    );

    expect(order.status).toBe('PAGADO');
    expect(order.deliveryStatus).toBe(
      DeliveryStatus.SHIPPED,
    );

    expect(mail.sendOrderStatusUpdateEmail)
      .toHaveBeenCalledTimes(1);

    const s = await snapshot(f);

    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
  });


  async function checkoutFixture() {
    const f = await fixture();

    await db.query(
      'DELETE FROM payment_transaction WHERE id = $1',
      [f.paymentId],
    );

    const hash = createHash('sha256')
      .update(guestToken)
      .digest('hex');

    await db.query(
      `UPDATE "order"
       SET "guestAccessTokenHash" = $1,
           "guestAccessExpiresAt" =
             NOW() + INTERVAL '30 minutes'
       WHERE id = $2`,
      [hash, f.orderId],
    );

    return f;
  }

  it('crea un pago para un invitado autorizado', async () => {
    const f = await checkoutFixture();

    const result = await service.createPayment(
      f.orderId, undefined, guestToken,
    );

    expect(result.token).toBeTruthy();
    expect(flowPost).toHaveBeenCalledTimes(1);

    const [payment] = await db.query(
      `SELECT * FROM payment_transaction
       WHERE "orderId" = $1`,
      [f.orderId],
    );

    expect(payment.attemptState).toBe('ACTIVE');
    expect(payment.token).toBe(result.token);
    expect(Number(payment.amount)).toBe(3000);
    expect(payment.currency).toBe('CLP');

    const [url, body] = flowPost.mock.calls[0];
    const params = new URLSearchParams(body);

    expect(url).toBe(
      'https://sandbox.flow.cl/api/payment/create',
    );

    expect(params.get('amount')).toBe('3000');
    expect(params.get('currency')).toBe('CLP');
    expect(params.get('commerceOrder'))
      .toBe(payment.commerceOrder);
    expect(params.get('s')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rechaza crear un pago sin autorizacion', async () => {
    const f = await checkoutFixture();

    await expect(
      service.createPayment(f.orderId, 999999),
    ).rejects.toThrow();

    expect(flowPost).not.toHaveBeenCalled();
  });

  it('rechaza crear pagos de pedidos vencidos', async () => {
    const f = await checkoutFixture();

    await db.query(
      `UPDATE "order"
       SET "expiresAt" = NOW() - INTERVAL '1 hour'
       WHERE id = $1`,
      [f.orderId],
    );

    await expect(
      service.createPayment(
        f.orderId, undefined, guestToken,
      ),
    ).rejects.toThrow();

    expect(flowPost).not.toHaveBeenCalled();
  });

  it('reutiliza un pago activo sin crear otro cobro', async () => {
    const f = await checkoutFixture();

    const first = await service.createPayment(
      f.orderId, undefined, guestToken,
    );

    const second = await service.createPayment(
      f.orderId, undefined, guestToken,
    );

    expect(first).toEqual(second);
    expect(flowPost).toHaveBeenCalledTimes(1);
  });

  it('impide crear cobros simultaneos duplicados', async () => {
    const f = await checkoutFixture();

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        service.createPayment(
          f.orderId, undefined, guestToken,
        ),
      ),
    );

    expect(
      results.some(r => r.status === 'fulfilled'),
    ).toBe(true);

    expect(flowPost).toHaveBeenCalledTimes(1);

    const payments = await db.query(
      `SELECT id FROM payment_transaction
       WHERE "orderId" = $1`,
      [f.orderId],
    );

    expect(payments).toHaveLength(1);
  });

  it('conserva un intento desconocido ante errores de Flow', async () => {
    const f = await checkoutFixture();

    flowPost.mockRejectedValueOnce(
      new Error('Timeout simulado'),
    );

    await expect(
      service.createPayment(
        f.orderId, undefined, guestToken,
      ),
    ).rejects.toThrow();

    const [payment] = await db.query(
      `SELECT "attemptState", "requiresReview"
       FROM payment_transaction
       WHERE "orderId" = $1`,
      [f.orderId],
    );

    expect(payment.attemptState).toBe('UNKNOWN');
    expect(payment.requiresReview).toBe(true);

    await expect(
      service.createPayment(
        f.orderId, undefined, guestToken,
      ),
    ).rejects.toThrow();

    expect(flowPost).toHaveBeenCalledTimes(1);
  });

  it('rechaza una URL externa no autorizada', async () => {
    const f = await checkoutFixture();

    flowPost.mockResolvedValueOnce({
      data: {
        token: 'test-token',
        url: 'https://example.invalid/payment',
        flowOrder: 900000001,
      },
    });

    await expect(
      service.createPayment(
        f.orderId, undefined, guestToken,
      ),
    ).rejects.toThrow();

    const [payment] = await db.query(
      `SELECT "attemptState", "requiresReview"
       FROM payment_transaction
       WHERE "orderId" = $1`,
      [f.orderId],
    );

    expect(payment.attemptState).toBe('UNKNOWN');
    expect(payment.requiresReview).toBe(true);
  });

  it('rechaza tokens invalidos devueltos por Flow', async () => {
    const f = await checkoutFixture();

    flowPost.mockResolvedValueOnce({
      data: {
        token: 'token invalido!',
        url: 'https://sandbox.flow.cl/app/web/pay.php',
        flowOrder: 900000002,
      },
    });

    await expect(
      service.createPayment(
        f.orderId, undefined, guestToken,
      ),
    ).rejects.toThrow();

    const [payment] = await db.query(
      `SELECT "attemptState", "requiresReview"
       FROM payment_transaction
       WHERE "orderId" = $1`,
      [f.orderId],
    );

    expect(payment.attemptState).toBe('UNKNOWN');
    expect(payment.requiresReview).toBe(true);
  });


  it('concilia un pago sin token mediante referencia', async () => {
    const f = await fixture();
    const response = responses.get(f.token);

    await db.query(
      `UPDATE payment_transaction
       SET token = NULL,
           "flowOrder" = NULL,
           "attemptState" = 'UNKNOWN',
           "requiresReview" = true
       WHERE id = $1`,
      [f.paymentId],
    );

    const flowGet = jest.spyOn(axios, 'get')
      .mockResolvedValueOnce({ data: response });

    try {
      const result = await service.reconcilePayment(
        f.paymentId,
      );

      expect(result.state).toBe('processed');
      expect(flowGet).toHaveBeenCalledTimes(1);

      const url = new URL(flowGet.mock.calls[0][0]);

      expect(url.hostname).toBe('sandbox.flow.cl');

      expect(url.pathname).toBe(
        '/api/payment/getStatusByCommerceId',
      );

      expect(url.searchParams.get('commerceId'))
        .toBe(response.commerceOrder);

      expect(url.searchParams.get('s'))
        .toMatch(/^[a-f0-9]{64}$/);

      const s = await snapshot(f);

      expect(s.product.stock).toBe(7);
      expect(s.order.status).toBe('PAGADO');
      expect(s.payment.attemptState).toBe('PROCESSED');
      expect(s.movements).toHaveLength(1);

      expect(flowPost).not.toHaveBeenCalled();
    } finally {
      flowGet.mockRestore();
    }
  });

  it('concilia un pago activo mediante su token', async () => {
    const f = await fixture();

    const result = await service.reconcilePayment(
      f.paymentId,
    );

    const s = await snapshot(f);

    expect(result.state).toBe('processed');
    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(flowPost).not.toHaveBeenCalled();
  });

  it('omite la conciliacion de pagos procesados', async () => {
    const f = await fixture();

    await service.confirmPayment({ token: f.token });

    const result = await service.reconcilePayment(
      f.paymentId,
    );

    expect(result.state).toBe('skipped');

    const s = await snapshot(f);

    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(flowPost).not.toHaveBeenCalled();
  });

  it('no interfiere con intentos de creacion recientes', async () => {
    const f = await fixture();

    await db.query(
      `UPDATE payment_transaction
       SET "attemptState" = 'CREATING',
           token = NULL,
           "createdAt" = NOW()
       WHERE id = $1`,
      [f.paymentId],
    );

    const result = await service.reconcilePayment(
      f.paymentId,
    );

    expect(result.state).toBe('creating');

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
    expect(flowPost).not.toHaveBeenCalled();
  });

  it('conserva intentos desconocidos si falla la conciliacion', async () => {
    const f = await fixture();

    await db.query(
      `UPDATE payment_transaction
       SET token = NULL,
           "flowOrder" = NULL,
           "attemptState" = 'UNKNOWN',
           "requiresReview" = true
       WHERE id = $1`,
      [f.paymentId],
    );

    const flowGet = jest.spyOn(axios, 'get')
      .mockRejectedValueOnce(
        new Error('Interrupcion simulada'),
      );

    try {
      await expect(
        service.reconcilePayment(f.paymentId),
      ).rejects.toThrow();

      const s = await snapshot(f);

      expect(s.payment.attemptState).toBe('UNKNOWN');
      expect(s.payment.requiresReview).toBe(true);
      expect(s.product.stock).toBe(10);
      expect(s.movements).toHaveLength(0);
      expect(flowPost).not.toHaveBeenCalled();
    } finally {
      flowGet.mockRestore();
    }
  });


  it('respeta la desactivacion de conciliacion', async () => {
    const previous =
      process.env.FLOW_RECONCILIATION_ENABLED;

    process.env.FLOW_RECONCILIATION_ENABLED = 'false';

    const reconcile = jest.spyOn(
      service, 'reconcilePayment',
    );

    try {
      await tasksService.handlePaymentReconciliation();

      expect(reconcile).not.toHaveBeenCalled();
    } finally {
      reconcile.mockRestore();

      if (previous === undefined) {
        delete process.env.FLOW_RECONCILIATION_ENABLED;
      } else {
        process.env.FLOW_RECONCILIATION_ENABLED = previous;
      }
    }
  });

  it('continua conciliando aunque un intento falle', async () => {
    const previous =
      process.env.FLOW_RECONCILIATION_ENABLED;

    process.env.FLOW_RECONCILIATION_ENABLED = 'true';

    const query = jest.fn().mockResolvedValue([
      { id: 101 },
      { id: 102 },
      { id: 103 },
    ]);

    const task = new TasksService(
      { manager: { query } } as any,
      alerts as any,
      service,
    );

    const reconcile = jest.spyOn(
      service, 'reconcilePayment',
    ).mockResolvedValue({
      message: 'OK',
      state: 'pending',
    }).mockRejectedValueOnce(
      new Error('Error simulado'),
    );

    try {
      await task.handlePaymentReconciliation();

      expect(reconcile).toHaveBeenCalledTimes(3);
      expect(reconcile).toHaveBeenCalledWith(101);
      expect(reconcile).toHaveBeenCalledWith(102);
      expect(reconcile).toHaveBeenCalledWith(103);

      expect(query.mock.calls[0][0])
        .toContain('LIMIT 10');
    } finally {
      reconcile.mockRestore();

      if (previous === undefined) {
        delete process.env.FLOW_RECONCILIATION_ENABLED;
      } else {
        process.env.FLOW_RECONCILIATION_ENABLED = previous;
      }
    }
  });

  it('impide ejecuciones simultaneas de conciliacion', async () => {
    const previous =
      process.env.FLOW_RECONCILIATION_ENABLED;

    process.env.FLOW_RECONCILIATION_ENABLED = 'true';

    const query = jest.fn().mockResolvedValue([
      { id: 201 },
    ]);

    const task = new TasksService(
      { manager: { query } } as any,
      alerts as any,
      service,
    );

    const reconcile = jest.spyOn(
      service, 'reconcilePayment',
    ).mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));

      return {
        message: 'OK',
        state: 'pending',
      };
    });

    try {
      await Promise.all([
        task.handlePaymentReconciliation(),
        task.handlePaymentReconciliation(),
        task.handlePaymentReconciliation(),
      ]);

      expect(query).toHaveBeenCalledTimes(1);
      expect(reconcile).toHaveBeenCalledTimes(1);
    } finally {
      reconcile.mockRestore();

      if (previous === undefined) {
        delete process.env.FLOW_RECONCILIATION_ENABLED;
      } else {
        process.env.FLOW_RECONCILIATION_ENABLED = previous;
      }
    }
  });


  async function posFixture(
    stock = 10,
    role = UserRole.ADMIN,
    active = true,
  ) {
    const f = await fixture(stock);

    const seller = await db.getRepository(User).save({
      name: 'Vendedor de prueba',
      email: `${randomUUID()}@example.invalid`,
      password: 'NOT-A-REAL-PASSWORD',
      role,
      isActive: active,
    });

    const dto: CreatePosOrderDto = {
      posRequestId: randomUUID(),
      items: [
        {
          productId: f.productId,
          quantity: 3,
        },
      ],
      paymentMethod: 'EFECTIVO',
      cashReceived: 5000,
    };

    return { f, seller, dto };
  }

  it('registra una venta POS en efectivo', async () => {
    const { f, seller, dto } = await posFixture();

    const result = await ordersService.createPosOrder(
      dto, seller,
    );

    const s = await snapshot(f);

    expect(result.channel).toBe('POS');
    expect(result.status).toBe('PAGADO');
    expect(result.deliveryStatus).toBe('DELIVERED');
    expect(result.total).toBe(3000);
    expect(result.cashReceived).toBe(5000);
    expect(result.changeGiven).toBe(2000);
    expect(s.product.stock).toBe(7);
    expect(s.movements).toHaveLength(1);
    expect(flowPost).not.toHaveBeenCalled();
  });

  it.each([
    'DEBITO',
    'CREDITO',
    'TRANSFERENCIA',
  ])('registra una venta POS con %s sin Flow', async method => {
    const { f, seller, dto } = await posFixture();

    dto.paymentMethod = method;

    const result = await ordersService.createPosOrder(
      dto, seller,
    );

    const s = await snapshot(f);

    expect(result.paymentMethod).toBe(method);
    expect(result.status).toBe('PAGADO');
    expect(result.cashReceived).toBe(0);
    expect(result.changeGiven).toBe(0);
    expect(s.product.stock).toBe(7);

    const payments = await db.query(
      `SELECT id FROM payment_transaction
       WHERE "orderId" = $1`,
      [result.id],
    );

    expect(payments).toHaveLength(0);
    expect(flowPost).not.toHaveBeenCalled();
  });

  it('calcula el vuelto sin confiar en el frontend', async () => {
    const { seller, dto } = await posFixture();

    dto.changeGiven = 999999;

    const result = await ordersService.createPosOrder(
      dto, seller,
    );

    expect(result.changeGiven).toBe(2000);
  });

  it('rechaza ventas POS con efectivo insuficiente', async () => {
    const { f, seller, dto } = await posFixture();

    dto.cashReceived = 1000;

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza ventas POS con stock insuficiente', async () => {
    const { f, seller, dto } = await posFixture(2);

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(2);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza productos duplicados en POS', async () => {
    const { f, seller, dto } = await posFixture();

    dto.items.push({ ...dto.items[0] });

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza precios negativos en POS', async () => {
    const { f, seller, dto } = await posFixture();

    dto.items[0].price = -1000;

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza cantidades negativas en POS', async () => {
    const { f, seller, dto } = await posFixture();

    dto.items[0].quantity = -3;

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza vendedores sin rol administrador', async () => {
    const { f, seller, dto } = await posFixture(
      10, UserRole.CUSTOMER,
    );

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza vendedores desactivados', async () => {
    const { f, seller, dto } = await posFixture(
      10, UserRole.ADMIN, false,
    );

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(s.movements).toHaveLength(0);
  });

  it('rechaza WEBPAY como metodo de pago POS', async () => {
    const { f, seller, dto } = await posFixture();

    dto.paymentMethod = 'WEBPAY';

    await expect(
      ordersService.createPosOrder(dto, seller),
    ).rejects.toThrow();

    const s = await snapshot(f);

    expect(s.product.stock).toBe(10);
    expect(flowPost).not.toHaveBeenCalled();
  });

  it('no expone credenciales del vendedor POS', async () => {
    const { seller, dto } = await posFixture();

    const result = await ordersService.createPosOrder(
      dto, seller,
    );

    expect(result.seller).toEqual({
      id: seller.id,
      name: seller.name,
    });

    const json = JSON.stringify(result);

    expect(json).not.toContain('password');
    expect(json).not.toContain('resetPasswordToken');
    expect(json).not.toContain(seller.password);
  });

  it('impide sobreventa POS con solicitudes simultaneas', async () => {
    const { f, seller, dto } = await posFixture(5);

    const results = await Promise.allSettled([
      ordersService.createPosOrder(dto, seller),
      ordersService.createPosOrder({
        ...dto,
        posRequestId: randomUUID(),
      }, seller),
    ]);

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(r => r.status === 'rejected'),
    ).toHaveLength(1);

    const s = await snapshot(f);

    expect(s.product.stock).toBe(2);
    expect(s.movements).toHaveLength(1);
  });

  it('mantiene inventario consistente entre WEB y POS', async () => {
    const { f, seller, dto } = await posFixture(5);

    const results = await Promise.allSettled([
      ordersService.createPosOrder(dto, seller),
      service.confirmPayment({ token: f.token }),
    ]);

    expect(results[1].status).toBe('fulfilled');

    const s = await snapshot(f);

    expect(s.product.stock).toBe(2);
    expect(s.movements).toHaveLength(1);

    if (results[0].status === 'fulfilled') {
      expect(s.payment.attemptState).toBe('REVIEW');
      expect(s.payment.requiresReview).toBe(true);
      expect(s.order.status).toBe('PENDIENTE');
    } else {
      expect(s.payment.attemptState).toBe('PROCESSED');
      expect(s.order.status).toBe('PAGADO');
    }

    expect(flowPost).not.toHaveBeenCalled();
  });


  async function adminProductDto(stock = 10) {
    const key = randomUUID();

    const brand = await db.getRepository(Brand).save({
      name: `TEST-ADMIN-${key}`,
    });

    return {
      code: `ADMIN-${key}`,
      name: 'Producto administrativo de prueba',
      price: 1000,
      costPrice: 500,
      stock,
      brandId: brand.id,
    };
  }

  async function adminMovements(productId: number) {
    return db.getRepository(Kardex).find({
      where: { product: { id: productId } },
      order: { id: 'ASC' },
    });
  }

  it('crea producto con stock inicial auditado', async () => {
    const dto = await adminProductDto(10);

    const product = await products.create(
      dto, undefined as any,
    );

    expect(product.stock).toBe(10);

    const movements = await adminMovements(product.id);

    expect(movements).toHaveLength(1);
    expect(movements[0].previousStock).toBe(0);
    expect(movements[0].newStock).toBe(10);
    expect(movements[0].quantity).toBe(10);
  });

  it('crea producto sin movimientos cuando stock es cero', async () => {
    const dto = await adminProductDto(0);

    const product = await products.create(
      dto, undefined as any,
    );

    expect(product.stock).toBe(0);

    expect(
      await adminMovements(product.id),
    ).toHaveLength(0);
  });

  it('revierte creacion si falla Kardex', async () => {
    const dto = await adminProductDto(10);

    const spy = jest.spyOn(kardex, 'registerMovement')
      .mockRejectedValueOnce(
        new Error('Fallo simulado de Kardex'),
      );

    try {
      await expect(
        products.create(dto, undefined as any),
      ).rejects.toThrow();

      expect(
        await db.getRepository(Product).findOneBy({
          code: dto.code,
        }),
      ).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('registra ajuste positivo administrativo', async () => {
    const f = await fixture(10);

    const result = await products.update(
      f.productId,
      { stock: 15, expectedStock: 10 },
    );

    expect(result.stock).toBe(15);

    const movements = await adminMovements(f.productId);

    expect(movements).toHaveLength(1);
    expect(movements[0].quantity).toBe(5);
    expect(movements[0].previousStock).toBe(10);
    expect(movements[0].newStock).toBe(15);
  });

  it('registra ajuste negativo administrativo', async () => {
    const f = await fixture(10);

    const result = await products.update(
      f.productId,
      { stock: 4, expectedStock: 10 },
    );

    expect(result.stock).toBe(4);

    const movements = await adminMovements(f.productId);

    expect(movements).toHaveLength(1);
    expect(movements[0].quantity).toBe(6);
    expect(movements[0].previousStock).toBe(10);
    expect(movements[0].newStock).toBe(4);
  });

  it('rechaza stock administrativo negativo', async () => {
    const f = await fixture(10);

    await expect(
      products.update(f.productId, { stock: -1, expectedStock: 10 }),
    ).rejects.toThrow();

    const current = await snapshot(f);

    expect(current.product.stock).toBe(10);
    expect(current.movements).toHaveLength(0);
  });

  it('revierte modificaciones si falla Kardex', async () => {
    const f = await fixture(10);

    const before = await db.getRepository(Product)
      .findOneByOrFail({ id: f.productId });

    const spy = jest.spyOn(kardex, 'registerMovement')
      .mockRejectedValueOnce(
        new Error('Fallo simulado de Kardex'),
      );

    try {
      await expect(
        products.update(f.productId, {
          stock: 20,
          expectedStock: 10,
          name: 'Nombre que debe revertirse',
          price: 9999,
        }),
      ).rejects.toThrow();

      const after = await db.getRepository(Product)
        .findOneByOrFail({ id: f.productId });

      expect(after.stock).toBe(10);
      expect(after.name).toBe(before.name);
      expect(after.price).toBe(before.price);

      expect(
        await adminMovements(f.productId),
      ).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('conserva stock cuando una edicion coincide con una venta POS', async () => {
    const { f, seller, dto } = await posFixture(10);

    await Promise.all([
      products.update(f.productId, {
        name: 'Producto actualizado',
      }),
      ordersService.createPosOrder(dto, seller),
    ]);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const product = await db.getRepository(Product)
      .findOneByOrFail({ id: f.productId });

    expect(product.name).toBe('Producto actualizado');
  });


  async function bulkRow(overrides: any = {}) {
    const key = randomUUID();

    return {
      code: `BULK-${key}`,
      barcode: `BAR-${key}`,
      name: 'Producto Excel de prueba',
      price: 1000,
      stock: 10,
      brandName: `BRAND-${key}`,
      costPrice: 500,
      ...overrides,
    };
  }

  async function bulkWorkbook(rows: any[]) {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet(
      'Plantilla Productos',
    );

    sheet.columns = [
      { header: 'code', key: 'code' },
      { header: 'barcode', key: 'barcode' },
      { header: 'name', key: 'name' },
      { header: 'description', key: 'description' },
      { header: 'costPrice', key: 'costPrice' },
      { header: 'price', key: 'price' },
      { header: 'stock', key: 'stock' },
      { header: 'brandName', key: 'brandName' },
      { header: 'gameName', key: 'gameName' },
      { header: 'editionName', key: 'editionName' },
      { header: 'category', key: 'category' },
      { header: 'rarityName', key: 'rarityName' },
      { header: 'offerPrice', key: 'offerPrice' },
      { header: 'purchaseLimit', key: 'purchaseLimit' },
      { header: 'isVisible', key: 'isVisible' },
      { header: 'imageUrl', key: 'imageUrl' },
    ];

    rows.forEach(row => sheet.addRow(row));

    return workbook.xlsx.writeBuffer();
  }

  it('importa producto nuevo con stock auditado', async () => {
    const row = await bulkRow();

    await products.bulkCreate(
      await bulkWorkbook([row]),
    );

    const product = await db.getRepository(Product)
      .findOneByOrFail({ code: row.code });

    expect(product.stock).toBe(10);

    const movements = await adminMovements(product.id);

    expect(movements).toHaveLength(1);
    expect(movements[0].previousStock).toBe(0);
    expect(movements[0].newStock).toBe(10);
  });

  it('incrementa stock existente mediante Excel', async () => {
    const row = await bulkRow();

    await products.bulkCreate(
      await bulkWorkbook([row]),
    );

    await products.bulkCreate(
      await bulkWorkbook([{ ...row, stock: 5 }]),
    );

    const product = await db.getRepository(Product)
      .findOneByOrFail({ code: row.code });

    expect(product.stock).toBe(15);

    const movements = await adminMovements(product.id);

    expect(movements).toHaveLength(2);
    expect(movements[1].previousStock).toBe(10);
    expect(movements[1].newStock).toBe(15);
  });

  it('calcula costo promedio ponderado en Excel', async () => {
    const row = await bulkRow({
      stock: 10,
      costPrice: 500,
    });

    await products.bulkCreate(
      await bulkWorkbook([row]),
    );

    await products.bulkCreate(
      await bulkWorkbook([{
        ...row,
        stock: 5,
        costPrice: 800,
      }]),
    );

    const product = await db.getRepository(Product)
      .findOneByOrFail({ code: row.code });

    expect(product.stock).toBe(15);
    expect(Number(product.costPrice)).toBe(600);
  });

  it('rechaza productos duplicados en Excel', async () => {
    const row = await bulkRow();

    await expect(
      products.bulkCreate(
        await bulkWorkbook([row, row]),
      ),
    ).rejects.toThrow();

    expect(
      await db.getRepository(Product)
        .findOneBy({ code: row.code }),
    ).toBeNull();

    expect(
      await db.getRepository(Brand)
        .findOneBy({ name: row.brandName }),
    ).toBeNull();
  });

  it('rechaza conflicto entre codigo y barcode', async () => {
    const first = await bulkRow();
    const second = await bulkRow();

    await products.bulkCreate(
      await bulkWorkbook([first, second]),
    );

    await expect(
      products.bulkCreate(
        await bulkWorkbook([{
          ...first,
          barcode: second.barcode,
          stock: 5,
        }]),
      ),
    ).rejects.toThrow();

    const a = await db.getRepository(Product)
      .findOneByOrFail({ code: first.code });

    const b = await db.getRepository(Product)
      .findOneByOrFail({ code: second.code });

    expect(a.stock).toBe(10);
    expect(b.stock).toBe(10);
  });

  it('revierte importacion completa por fila invalida', async () => {
    const valid = await bulkRow();
    const invalid = await bulkRow({ stock: -5 });

    await expect(
      products.bulkCreate(
        await bulkWorkbook([valid, invalid]),
      ),
    ).rejects.toThrow();

    expect(
      await db.getRepository(Product)
        .findOneBy({ code: valid.code }),
    ).toBeNull();

    expect(
      await db.getRepository(Brand)
        .findOneBy({ name: valid.brandName }),
    ).toBeNull();
  });

  it('revierte carga masiva si falla Kardex', async () => {
    const first = await bulkRow();
    const second = await bulkRow();

    const original = kardex.registerMovement.bind(kardex);
    let calls = 0;

    const spy = jest.spyOn(kardex, 'registerMovement')
      .mockImplementation(async (...args) => {
        calls++;

        if (calls === 2) {
          throw new Error('Fallo simulado de Kardex');
        }

        return original(...args);
      });

    try {
      await expect(
        products.bulkCreate(
          await bulkWorkbook([first, second]),
        ),
      ).rejects.toThrow();

      expect(calls).toBe(2);

      for (const row of [first, second]) {
        expect(
          await db.getRepository(Product)
            .findOneBy({ code: row.code }),
        ).toBeNull();

        expect(
          await db.getRepository(Brand)
            .findOneBy({ name: row.brandName }),
        ).toBeNull();
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('mantiene stock entre carga Excel y venta POS', async () => {
    const { f, seller, dto } = await posFixture(10);

    const product = await db.getRepository(Product)
      .findOneOrFail({
        where: { id: f.productId },
        relations: ['brand'],
      });

    const row = await bulkRow({
      code: product.code,
      barcode: product.barcode || '',
      brandName: product.brand.name,
      stock: 5,
      costPrice: 500,
    });

    const buffer = await bulkWorkbook([row]);

    await Promise.all([
      products.bulkCreate(buffer),
      ordersService.createPosOrder(dto, seller),
    ]);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(12);
    expect(current.movements).toHaveLength(2);
  });


  it('mantiene stock entre carga Excel y venta WEB', async () => {
    const f = await fixture(10, 3);

    const product = await db.getRepository(Product)
      .findOneOrFail({
        where: { id: f.productId },
        relations: ['brand'],
      });

    const row = await bulkRow({
      code: product.code,
      barcode: product.barcode || '',
      brandName: product.brand.name,
      stock: 5,
      costPrice: 500,
    });

    const buffer = await bulkWorkbook([row]);

    await Promise.all([
      products.bulkCreate(buffer),
      service.confirmPayment({ token: f.token }),
    ]);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(12);
    expect(current.movements).toHaveLength(2);
    expect(current.order.status).toBe('PAGADO');
    expect(current.payment.attemptState).toBe('PROCESSED');
    expect(current.payment.requiresReview).toBe(false);
    expect(flowPost).not.toHaveBeenCalled();
  });


  it('protege historial Kardex al eliminar producto', async () => {
    const dto = await adminProductDto(10);
    const product = await products.create(dto, undefined as any);

    await expect(
      products.remove(product.id),
    ).rejects.toMatchObject({
      status: 409,
    });

    expect(
      await db.getRepository(Product)
        .findOneBy({ id: product.id }),
    ).not.toBeNull();

    expect(
      await adminMovements(product.id),
    ).toHaveLength(1);
  });

  it('PostgreSQL impide eliminar producto con Kardex', async () => {
    const dto = await adminProductDto(10);
    const product = await products.create(dto, undefined as any);

    await expect(
      db.query(
        'DELETE FROM products WHERE id = $1',
        [product.id],
      ),
    ).rejects.toMatchObject({
      code: '23503',
    });

    expect(
      await adminMovements(product.id),
    ).toHaveLength(1);
  });

  it('permite eliminar producto sin referencias', async () => {
    const dto = await adminProductDto(0);
    const product = await products.create(dto, undefined as any);

    await products.remove(product.id);

    expect(
      await db.getRepository(Product)
        .findOneBy({ id: product.id }),
    ).toBeNull();
  });

  it('ocultar producto conserva stock e historial', async () => {
    const dto = await adminProductDto(10);
    const product = await products.create(dto, undefined as any);

    const result = await products.update(
      product.id,
      { isVisible: false },
    );

    expect(result.isVisible).toBe(false);
    expect(result.stock).toBe(10);

    expect(
      await adminMovements(product.id),
    ).toHaveLength(1);
  });


  it.each([
    'javascript:alert(1)',
    'http://example.com/image.png',
    '/uploads/../archivo.png',
  ])('rechaza URL insegura durante importacion: %s',
    async imageUrl => {
      const row = await bulkRow({ imageUrl });
      const buffer = await bulkWorkbook([row]);

      await expect(
        products.bulkCreate(buffer),
      ).rejects.toThrow();

      expect(
        await db.getRepository(Product)
          .findOneBy({ code: row.code }),
      ).toBeNull();
    },
  );

  it('importa producto con imagen HTTPS valida', async () => {
    const imageUrl = 'https://cdn.example.com/product.webp';
    const row = await bulkRow({ imageUrl });
    const buffer = await bulkWorkbook([row]);

    await products.bulkCreate(buffer);

    const product = await db.getRepository(Product)
      .findOneByOrFail({ code: row.code });

    expect(product.imageUrl).toBe(imageUrl);
  });


  it('rechaza ajuste sin expectedStock', async () => {
    const f = await fixture(10);

    await expect(
      products.update(f.productId, {
        stock: 15,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(10);
    expect(current.movements).toHaveLength(0);
  });

  it('rechaza ajuste con stock desactualizado', async () => {
    const f = await fixture(10);

    await expect(
      products.update(f.productId, {
        stock: 15,
        expectedStock: 12,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(10);
    expect(current.movements).toHaveLength(0);
  });

  it('rechaza expectedStock negativo', async () => {
    const f = await fixture(10);

    await expect(
      products.update(f.productId, {
        stock: 15,
        expectedStock: -1,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(10);
    expect(current.movements).toHaveLength(0);
  });

  it('no genera Kardex si stock permanece igual', async () => {
    const f = await fixture(10);

    const result = await products.update(
      f.productId,
      {
        stock: 10,
        expectedStock: 10,
      },
    );

    expect(result.stock).toBe(10);

    expect(
      await adminMovements(f.productId),
    ).toHaveLength(0);
  });

  it('protege stock despues de una venta POS', async () => {
    const { f, seller, dto } = await posFixture(10);

    await ordersService.createPosOrder(dto, seller);

    await expect(
      products.update(f.productId, {
        stock: 10,
        expectedStock: 10,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('solo permite un ajuste simultaneo con igual stock esperado', async () => {
    const f = await fixture(10);

    const results = await Promise.allSettled([
      products.update(f.productId, {
        stock: 15,
        expectedStock: 10,
      }),
      products.update(f.productId, {
        stock: 20,
        expectedStock: 10,
      }),
    ]);

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(r => r.status === 'rejected'),
    ).toHaveLength(1);

    const current = await snapshot(f);

    expect([15, 20]).toContain(current.product.stock);
    expect(current.movements).toHaveLength(1);
  });


  it('recupera una venta POS repetida', async () => {
    const { f, seller, dto } = await posFixture(10);

    const first = await ordersService.createPosOrder(dto, seller);
    const second = await ordersService.createPosOrder(dto, seller);

    expect(second).toEqual(first);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const [count] = await db.query(
      'SELECT COUNT(*)::int AS total FROM "order" WHERE "posRequestId" = $1',
      [dto.posRequestId],
    );

    expect(count.total).toBe(1);
  });

  it('procesa reintentos POS simultaneos una sola vez', async () => {
    const { f, seller, dto } = await posFixture(10);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        ordersService.createPosOrder(dto, seller),
      ),
    );

    expect(new Set(results.map(r => r.id)).size).toBe(1);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('rechaza UUID POS reutilizado con otra cantidad', async () => {
    const { f, seller, dto } = await posFixture(10);

    await ordersService.createPosOrder(dto, seller);

    await expect(
      ordersService.createPosOrder({
        ...dto,
        items: [{
          ...dto.items[0],
          quantity: 2,
        }],
      }, seller),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('rechaza UUID POS utilizado por otro vendedor', async () => {
    const { f, seller, dto } = await posFixture(10);
    const other = await posFixture(10);

    await ordersService.createPosOrder(dto, seller);

    await expect(
      ordersService.createPosOrder(dto, other.seller),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('rechaza UUID POS invalido', async () => {
    const { f, seller, dto } = await posFixture(10);

    await expect(
      ordersService.createPosOrder({
        ...dto,
        posRequestId: 'invalido',
      }, seller),
    ).rejects.toMatchObject({ status: 400 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(10);
    expect(current.movements).toHaveLength(0);
  });

  it('permite reintentar POS despues de rollback', async () => {
    const { f, seller, dto } = await posFixture(10);

    await expect(
      ordersService.createPosOrder({
        ...dto,
        cashReceived: 100,
      }, seller),
    ).rejects.toThrow();

    const before = await snapshot(f);

    expect(before.product.stock).toBe(10);
    expect(before.movements).toHaveLength(0);

    await ordersService.createPosOrder(dto, seller);

    const after = await snapshot(f);

    expect(after.product.stock).toBe(7);
    expect(after.movements).toHaveLength(1);
  });

  it('protege stock administrativo despues de una venta WEB', async () => {
    const f = await fixture(10, 3);

    await service.confirmPayment({ token: f.token });

    await expect(
      products.update(f.productId, {
        stock: 10,
        expectedStock: 10,
      }),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
    expect(current.order.status).toBe('PAGADO');
  });


  it('no duplica alertas ante reintentos POS', async () => {
    const { f, seller, dto } = await posFixture(10);

    const alerts = (ordersService as any).stockAlertsService;

    const spy = jest.spyOn(alerts, 'checkAndAlert')
      .mockResolvedValue(undefined);

    try {
      spy.mockClear();

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          ordersService.createPosOrder(dto, seller),
        ),
      );

      expect(new Set(results.map(r => r.id)).size).toBe(1);

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith([f.productId]);

      const current = await snapshot(f);

      expect(current.product.stock).toBe(7);
      expect(current.movements).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });


  async function returnFixture() {
    const alerts = (ordersService as any).stockAlertsService;

    alerts.checkAndAlert.mockResolvedValue(undefined);

    const { f, seller, dto } = await posFixture(10);

    const sale = await ordersService.createPosOrder(
      dto, seller,
    );

    const returns = new SaleReturnsService(
      db.manager,
      kardex,
    );

    const request: CreateSaleReturnDto = {
      requestId: randomUUID(),
      reason: 'Devolucion de prueba',
      refundMethod: 'EFECTIVO',
      refundConfirmed: true,
      items: [{
        orderItemId: sale.items[0].id,
        quantity: 2,
        restockQuantity: 1,
      }],
    };

    return {
      f, seller, sale, returns, request,
    };
  }


  it('registra devolucion parcial POS', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    const result = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    expect(result.amount).toBe(2000);
    expect(result.items[0].quantity).toBe(2);
    expect(result.items[0].restockQuantity).toBe(1);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });

  it('registra devolucion total POS', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    request.items[0].quantity = 3;
    request.items[0].restockQuantity = 3;

    const result = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    expect(result.amount).toBe(3000);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(10);
    expect(current.movements).toHaveLength(2);
  });

  it('no reincorpora productos danados', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    request.items[0].restockQuantity = 0;

    const result = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    expect(result.amount).toBe(2000);
    expect(result.items[0].returnKardexId).toBeNull();

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('rechaza devolucion superior a cantidad vendida', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    request.items[0].quantity = 4;

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('rechaza reincorporacion superior a devolucion', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    request.items[0].restockQuantity = 3;

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 400 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
  });

  it('rechaza devolucion sin confirmacion', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    request.refundConfirmed = false;

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 400 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
  });


  it('no duplica devoluciones POS', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    const first = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    const second = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    expect(second).toEqual(first);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });

  it('rechaza UUID de devolucion con datos modificados', async () => {
    const { seller, sale, returns, request } =
      await returnFixture();

    await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    request.reason = 'Motivo diferente';

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('impide devoluciones acumuladas excesivas', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    await expect(
      returns.createPosReturn(
        sale.id,
        { ...request, requestId: randomUUID() },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
  });

  it('protege devoluciones simultaneas POS', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    const results = await Promise.allSettled([
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
      returns.createPosReturn(
        sale.id,
        { ...request, requestId: randomUUID() },
        seller.id,
      ),
    ]);

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(r => r.status === 'rejected'),
    ).toHaveLength(1);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });

  it('rechaza productos de otra venta en devolucion', async () => {
    const { seller, sale, returns, request } =
      await returnFixture();

    const other = await returnFixture();

    request.items[0].orderItemId =
      other.sale.items[0].id;

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rechaza devolucion WEB mediante servicio POS', async () => {
    const { f, seller, returns, request } =
      await returnFixture();

    await service.confirmPayment({ token: f.token });

    await expect(
      returns.createPosReturn(
        f.orderId, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });


  it('conserva costo historico en devolucion POS', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    await db.getRepository(Product).update(
      f.productId,
      { costPrice: 800 },
    );

    const result = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    const [movement] = await db.query(
      'SELECT "unitCost" FROM kardex WHERE id = $1',
      [result.items[0].returnKardexId],
    );

    expect(Number(movement.unitCost)).toBe(500);

    const product = await db.getRepository(Product)
      .findOneByOrFail({ id: f.productId });

    expect(Number(product.costPrice)).toBe(800);
    expect(product.stock).toBe(8);
  });

  it('rechaza devolucion por administrador desactivado', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    await db.getRepository(User).update(
      seller.id, { isActive: false },
    );

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 403 });

    expect((await snapshot(f)).product.stock).toBe(7);
  });

  it('rechaza devolucion por usuario no administrador', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    await db.getRepository(User).update(
      seller.id, { role: UserRole.CUSTOMER },
    );

    await expect(
      returns.createPosReturn(
        sale.id, request, seller.id,
      ),
    ).rejects.toMatchObject({ status: 403 });

    expect((await snapshot(f)).product.stock).toBe(7);
  });

  it('revierte devolucion si falla Kardex', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    const spy = jest.spyOn(kardex, 'registerMovement')
      .mockRejectedValueOnce(new Error('Fallo simulado'));

    try {
      await expect(
        returns.createPosReturn(
          sale.id, request, seller.id,
        ),
      ).rejects.toThrow('Fallo simulado');
    } finally {
      spy.mockRestore();
    }

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const [count] = await db.query(
      'SELECT COUNT(*)::int AS total FROM sale_returns WHERE order_id = $1',
      [sale.id],
    );

    expect(count.total).toBe(0);
  });

  it('procesa reintentos simultaneos de devolucion una vez', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        returns.createPosReturn(
          sale.id, request, seller.id,
        ),
      ),
    );

    const ids = results.map(result => {
      if (!('id' in result)) throw new Error('Se esperaba una devolución registrada');
      return result.id;
    });
    expect(new Set(ids).size).toBe(1);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });

  it('permite devoluciones parciales hasta completar venta', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    const first = await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    const second = await returns.createPosReturn(
      sale.id,
      {
        ...request,
        requestId: randomUUID(),
        items: [{
          ...request.items[0],
          quantity: 1,
          restockQuantity: 1,
        }],
      },
      seller.id,
    );

    expect(first.amount + second.amount).toBe(3000);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(9);
    expect(current.movements).toHaveLength(3);
  });

  it('rechaza metodo de reembolso diferente al original', async () => {
    const { f, seller, sale, returns, request } =
      await returnFixture();

    await expect(
      returns.createPosReturn(
        sale.id,
        {
          ...request,
          refundMethod: 'TRANSFERENCIA',
          refundReference: 'TEST-123',
        },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 400 });

    expect((await snapshot(f)).product.stock).toBe(7);
  });

  it('conserva venta original despues de devolucion', async () => {
    const { seller, sale, returns, request } =
      await returnFixture();

    await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    const [order] = await db.query(
      'SELECT total, status FROM "order" WHERE id = $1',
      [sale.id],
    );

    expect(Number(order.total)).toBe(3000);
    expect(order.status).toBe('PAGADO');
  });


  async function reservationFixture() {
    const fixture = await returnFixture();

    const { refundConfirmed, refundReference, ...prepare } =
      fixture.request;

    return { ...fixture, prepare };
  }

  it('prepara reserva POS sin modificar inventario', async () => {
    const { f, seller, sale, returns, prepare } =
      await reservationFixture();

    const result = await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    if (!('status' in result)) throw new Error('Se esperaba una reserva');
    expect(result.status).toBe('PREPARED');
    expect(result.amount).toBe(2000);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const [count] = await db.query(
      'SELECT COUNT(*)::int AS total FROM sale_returns WHERE order_id = $1',
      [sale.id],
    );

    expect(count.total).toBe(0);
  });

  it('no duplica reservas POS con igual UUID', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    const first = await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const second = await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    expect(second).toEqual(first);
  });

  it('rechaza reservas POS superiores al saldo', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expect(
      returns.preparePosReturn(
        sale.id,
        { ...prepare, requestId: randomUUID() },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('protege reservas POS simultaneas', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    const results = await Promise.allSettled([
      returns.preparePosReturn(
        sale.id, prepare, seller.id,
      ),
      returns.preparePosReturn(
        sale.id,
        { ...prepare, requestId: randomUUID() },
        seller.id,
      ),
    ]);

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    const rejected = results.filter(
      r => r.status === 'rejected',
    );

    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      reason: { status: 409 },
    });
  });

  it('bloquea devolucion directa con reserva activa', async () => {
    const { seller, sale, returns, prepare, request } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expect(
      returns.createPosReturn(
        sale.id,
        { ...request, requestId: randomUUID() },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('permite reservar saldo restante de venta POS', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    const first = await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const second = await returns.preparePosReturn(
      sale.id,
      {
        ...prepare,
        requestId: randomUUID(),
        items: [{
          ...prepare.items[0],
          quantity: 1,
          restockQuantity: 1,
        }],
      },
      seller.id,
    );

    expect(first.amount + second.amount).toBe(3000);
  });

  it('rechaza reserva con UUID y motivo modificado', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expect(
      returns.preparePosReturn(
        sale.id,
        { ...prepare, reason: 'Motivo diferente' },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('considera devoluciones anteriores al reservar', async () => {
    const { seller, sale, returns, prepare, request } =
      await reservationFixture();

    await returns.createPosReturn(
      sale.id, request, seller.id,
    );

    await expect(
      returns.preparePosReturn(
        sale.id,
        { ...prepare, requestId: randomUUID() },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });


  it('inicia reembolso POS reservado', async () => {
    const { f, seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const result = await returns.startPosRefund(
      prepare.requestId, seller.id,
    );

    expect(result.status).toBe('REFUND_IN_PROGRESS');

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);
  });

  it('impide iniciar dos veces el mismo reembolso', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await returns.startPosRefund(
      prepare.requestId, seller.id,
    );

    await expect(
      returns.startPosRefund(
        prepare.requestId, seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('protege inicio simultaneo de reembolso POS', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        returns.startPosRefund(
          prepare.requestId, seller.id,
        ),
      ),
    );

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(r => r.status === 'rejected'),
    ).toHaveLength(4);
  });

  it('rechaza iniciar reembolso de reserva vencida', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await db.query(
      `UPDATE sale_return_requests
       SET created_at = NOW() - INTERVAL '20 minutes',
           expires_at = NOW() - INTERVAL '5 minutes'
       WHERE id = $1`,
      [prepare.requestId],
    );

    await expect(
      returns.startPosRefund(
        prepare.requestId, seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rechaza iniciar reembolso por otro administrador', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    const other = await reservationFixture();

    expect(other.seller.id).not.toBe(seller.id);

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expect(
      returns.startPosRefund(
        prepare.requestId, other.seller.id,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });


  async function startedRefundFixture() {
    const fixture = await reservationFixture();

    await fixture.returns.preparePosReturn(
      fixture.sale.id,
      fixture.prepare,
      fixture.seller.id,
    );

    await fixture.returns.startPosRefund(
      fixture.prepare.requestId,
      fixture.seller.id,
    );

    return fixture;
  }

  it('confirma devolucion POS reservada', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    const result = await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    expect(result.amount).toBe(2000);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);

    const [reservation] = await db.query(
      `SELECT status, completed_return_id
       FROM sale_return_requests WHERE id = $1`,
      [prepare.requestId],
    );

    expect(reservation.status).toBe('COMPLETED');
    expect(reservation.completed_return_id).toBe(result.id);
  });

  it('no duplica confirmacion de reembolso POS', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    const first = await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    const second = await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    expect(second).toEqual(first);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });

  it('protege confirmaciones simultaneas de reembolso', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        returns.confirmPosRefund(
          prepare.requestId, seller.id, true,
        ),
      ),
    );

    expect(new Set(results.map(r => r.id)).size).toBe(1);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });

  it('rechaza confirmar reembolso no iniciado', async () => {
    const { f, seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expect(
      returns.confirmPosRefund(
        prepare.requestId, seller.id, true,
      ),
    ).rejects.toMatchObject({ status: 409 });

    expect((await snapshot(f)).product.stock).toBe(7);
  });

  it('rechaza confirmar reembolso sin declaracion', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    await expect(
      returns.confirmPosRefund(
        prepare.requestId, seller.id, false,
      ),
    ).rejects.toMatchObject({ status: 400 });

    expect((await snapshot(f)).product.stock).toBe(7);
  });

  it('rechaza confirmar reembolso por otro administrador', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    const other = await reservationFixture();

    expect(other.seller.id).not.toBe(seller.id);

    await expect(
      returns.confirmPosRefund(
        prepare.requestId, other.seller.id, true,
      ),
    ).rejects.toMatchObject({ status: 404 });

    expect((await snapshot(f)).product.stock).toBe(7);
  });

  it('conserva reserva si falla confirmacion Kardex', async () => {
    const { f, seller, sale, returns, prepare } =
      await startedRefundFixture();

    const spy = jest.spyOn(kardex, 'registerMovement')
      .mockRejectedValueOnce(new Error('Fallo simulado'));

    try {
      await expect(
        returns.confirmPosRefund(
          prepare.requestId, seller.id, true,
        ),
      ).rejects.toThrow('Fallo simulado');
    } finally {
      spy.mockRestore();
    }

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const [reservation] = await db.query(
      `SELECT status, completed_return_id
       FROM sale_return_requests WHERE id = $1`,
      [prepare.requestId],
    );

    expect(reservation.status).toBe('REFUND_IN_PROGRESS');
    expect(reservation.completed_return_id).toBeNull();

    const [count] = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM sale_returns WHERE order_id = $1`,
      [sale.id],
    );

    expect(count.total).toBe(0);

    const recovered = await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    expect(recovered.amount).toBe(2000);
    expect((await snapshot(f)).product.stock).toBe(8);
  });

  it('rechaza cambiar referencia de reembolso confirmado', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await returns.confirmPosRefund(
      prepare.requestId, seller.id, true, 'TEST-001',
    );

    await expect(
      returns.confirmPosRefund(
        prepare.requestId, seller.id, true, 'TEST-002',
      ),
    ).rejects.toMatchObject({ status: 409 });
  });


  it('cancela reserva POS sin modificar inventario', async () => {
    const { f, seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const result = await returns.cancelPosReturnRequest(
      prepare.requestId, seller.id,
    );

    expect(result.status).toBe('CANCELLED');

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const next = await returns.preparePosReturn(
      sale.id,
      { ...prepare, requestId: randomUUID() },
      seller.id,
    );

    expect(next.amount).toBe(2000);
  });

  it('permite repetir cancelacion de reserva POS', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const first = await returns.cancelPosReturnRequest(
      prepare.requestId, seller.id,
    );

    const second = await returns.cancelPosReturnRequest(
      prepare.requestId, seller.id,
    );

    expect(second).toEqual(first);
  });

  it('impide cancelar reembolso POS iniciado', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await expect(
      returns.cancelPosReturnRequest(
        prepare.requestId, seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('impide cancelar devolucion POS completada', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    await expect(
      returns.cancelPosReturnRequest(
        prepare.requestId, seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rechaza cancelar reserva de otro administrador', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    const other = await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expect(
      returns.cancelPosReturnRequest(
        prepare.requestId, other.seller.id,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('protege carrera entre cancelar e iniciar reembolso', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    const results = await Promise.allSettled([
      returns.cancelPosReturnRequest(
        prepare.requestId, seller.id,
      ),
      returns.startPosRefund(
        prepare.requestId, seller.id,
      ),
    ]);

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(r => r.status === 'rejected'),
    ).toHaveLength(1);

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect([
      'CANCELLED',
      'REFUND_IN_PROGRESS',
    ]).toContain(row.status);
  });


  async function expireReservationForTest(requestId: string) {
    await db.query(
      `UPDATE sale_return_requests
       SET created_at = NOW() - INTERVAL '20 minutes',
           expires_at = NOW() - INTERVAL '5 minutes'
       WHERE id = $1`,
      [requestId],
    );
  }

  async function runReturnExpirationForTest() {
    const service = new TasksService(
      db.getRepository(Order),
      {} as any,
      {} as any,
    );

    return service.handleExpiredReturnRequests();
  }

  it('expira reserva POS preparada', async () => {
    const { f, seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await expireReservationForTest(prepare.requestId);

    await runReturnExpirationForTest();

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect(row.status).toBe('EXPIRED');

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const next = await returns.preparePosReturn(
      sale.id,
      { ...prepare, requestId: randomUUID() },
      seller.id,
    );

    expect(next.amount).toBe(2000);
  });

  it('conserva reserva POS vigente', async () => {
    const { seller, sale, returns, prepare } =
      await reservationFixture();

    await returns.preparePosReturn(
      sale.id, prepare, seller.id,
    );

    await runReturnExpirationForTest();

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect(row.status).toBe('PREPARED');
  });

  it('no expira reembolso POS iniciado', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await expireReservationForTest(prepare.requestId);

    await runReturnExpirationForTest();

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect(row.status).toBe('REFUND_IN_PROGRESS');

    const result = await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    expect(result.amount).toBe(2000);
  });

  it('no expira reembolso POS en revision', async () => {
    const { seller, sale, returns, prepare } =
      await startedRefundFixture();

    await expireReservationForTest(prepare.requestId);

    await db.query(
      `UPDATE sale_return_requests
       SET status = 'REVIEW'
       WHERE id = $1`,
      [prepare.requestId],
    );

    await runReturnExpirationForTest();

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect(row.status).toBe('REVIEW');

    await expect(
      returns.preparePosReturn(
        sale.id,
        { ...prepare, requestId: randomUUID() },
        seller.id,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('no modifica devolucion completada al expirar reservas', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    const result = await returns.confirmPosRefund(
      prepare.requestId, seller.id, true,
    );

    await expireReservationForTest(prepare.requestId);

    await runReturnExpirationForTest();

    const [row] = await db.query(
      `SELECT status, completed_return_id
       FROM sale_return_requests WHERE id = $1`,
      [prepare.requestId],
    );

    expect(row.status).toBe('COMPLETED');
    expect(row.completed_return_id).toBe(result.id);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);
  });


  it('permite revision por otro administrador', async () => {
    const { f, seller, returns, prepare } =
      await startedRefundFixture();

    const other = await reservationFixture();

    expect(other.seller.id).not.toBe(seller.id);

    const result = await returns.reviewPosRefund(
      prepare.requestId,
      other.seller.id,
      'MARK_REVIEW',
      'Interrupcion de conexion',
    );

    expect(result.status).toBe('REVIEW');

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const [event] = await db.query(
      `SELECT admin_id, action, new_status
       FROM sale_return_review_events
       WHERE request_id = $1`,
      [prepare.requestId],
    );

    expect(event.admin_id).toBe(other.seller.id);
    expect(event.action).toBe('MARK_REVIEW');
    expect(event.new_status).toBe('REVIEW');
  });

  it('no duplica eventos de revision administrativa', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    const first = await returns.reviewPosRefund(
      prepare.requestId,
      seller.id,
      'MARK_REVIEW',
      'Conexion interrumpida',
    );

    const second = await returns.reviewPosRefund(
      prepare.requestId,
      seller.id,
      'MARK_REVIEW',
      'Conexion interrumpida',
    );

    expect(second).toEqual(first);

    const [count] = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM sale_return_review_events
       WHERE request_id = $1`,
      [prepare.requestId],
    );

    expect(count.total).toBe(1);
  });

  it('libera reserva tras verificar ausencia de reembolso', async () => {
    const { f, seller, sale, returns, prepare } =
      await startedRefundFixture();

    await returns.reviewPosRefund(
      prepare.requestId,
      seller.id,
      'MARK_REVIEW',
      'Reembolso interrumpido',
    );

    const result = await returns.reviewPosRefund(
      prepare.requestId,
      seller.id,
      'CONFIRM_NO_REFUND',
      'Caja revisada sin salida de dinero',
      'TEST-CAJA-001',
    );

    expect(result.status).toBe('CANCELLED');

    const current = await snapshot(f);

    expect(current.product.stock).toBe(7);
    expect(current.movements).toHaveLength(1);

    const next = await returns.preparePosReturn(
      sale.id,
      { ...prepare, requestId: randomUUID() },
      seller.id,
    );

    expect(next.amount).toBe(2000);

    const [count] = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM sale_return_review_events
       WHERE request_id = $1`,
      [prepare.requestId],
    );

    expect(count.total).toBe(2);
  });

  it('exige evidencia antes de liberar reserva en revision', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await returns.reviewPosRefund(
      prepare.requestId,
      seller.id,
      'MARK_REVIEW',
      'Reembolso interrumpido',
    );

    await expect(
      returns.reviewPosRefund(
        prepare.requestId,
        seller.id,
        'CONFIRM_NO_REFUND',
        'No se entrego dinero',
      ),
    ).rejects.toMatchObject({ status: 400 });

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect(row.status).toBe('REVIEW');
  });

  it('impide liberar reembolso sin revision previa', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await expect(
      returns.reviewPosRefund(
        prepare.requestId,
        seller.id,
        'CONFIRM_NO_REFUND',
        'Caja revisada',
        'TEST-CAJA-002',
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rechaza revision por administrador desactivado', async () => {
    const { seller, returns, prepare } =
      await startedRefundFixture();

    await db.getRepository(User).update(
      seller.id, { isActive: false },
    );

    await expect(
      returns.reviewPosRefund(
        prepare.requestId,
        seller.id,
        'MARK_REVIEW',
        'Revision no autorizada',
      ),
    ).rejects.toMatchObject({ status: 403 });
  });


  async function reviewedRefundFixture() {
    const fixture = await startedRefundFixture();

    await fixture.returns.reviewPosRefund(
      fixture.prepare.requestId,
      fixture.seller.id,
      'MARK_REVIEW',
      'Interrupcion durante reembolso',
    );

    return fixture;
  }

  it('recupera reembolso POS por otro administrador', async () => {
    const { f, seller, returns, prepare } =
      await reviewedRefundFixture();

    const other = await reservationFixture();

    expect(other.seller.id).not.toBe(seller.id);

    const result = await returns.confirmPosRefund(
      prepare.requestId,
      other.seller.id,
      true,
      undefined,
      'Dinero entregado y caja verificada',
      'TEST-CAJA-003',
    );

    expect(result.amount).toBe(2000);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);

    const [event] = await db.query(
      `SELECT admin_id, action, new_status
       FROM sale_return_review_events
       WHERE request_id = $1
       AND action = 'CONFIRM_REFUND'`,
      [prepare.requestId],
    );

    expect(event.admin_id).toBe(other.seller.id);
    expect(event.new_status).toBe('COMPLETED');
  });

  it('no duplica recuperacion administrativa de reembolso', async () => {
    const { f, seller, returns, prepare } =
      await reviewedRefundFixture();

    const confirm = () => returns.confirmPosRefund(
      prepare.requestId,
      seller.id,
      true,
      undefined,
      'Caja verificada',
      'TEST-CAJA-004',
    );

    const first = await confirm();
    const second = await confirm();

    expect(second).toEqual(first);

    const current = await snapshot(f);

    expect(current.product.stock).toBe(8);
    expect(current.movements).toHaveLength(2);

    const [count] = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM sale_return_review_events
       WHERE request_id = $1
       AND action = 'CONFIRM_REFUND'`,
      [prepare.requestId],
    );

    expect(count.total).toBe(1);
  });

  it('exige evidencia para recuperar reembolso POS', async () => {
    const { seller, returns, prepare } =
      await reviewedRefundFixture();

    await expect(
      returns.confirmPosRefund(
        prepare.requestId,
        seller.id,
        true,
        undefined,
        'Caja revisada',
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('impide confirmar revision sin procedimiento administrativo', async () => {
    const { seller, returns, prepare } =
      await reviewedRefundFixture();

    await expect(
      returns.confirmPosRefund(
        prepare.requestId, seller.id, true,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('protege decisiones administrativas simultaneas', async () => {
    const { seller, returns, prepare } =
      await reviewedRefundFixture();

    const results = await Promise.allSettled([
      returns.confirmPosRefund(
        prepare.requestId,
        seller.id,
        true,
        undefined,
        'Reembolso comprobado',
        'TEST-CAJA-005',
      ),
      returns.reviewPosRefund(
        prepare.requestId,
        seller.id,
        'CONFIRM_NO_REFUND',
        'Reembolso no realizado',
        'TEST-CAJA-006',
      ),
    ]);

    expect(
      results.filter(r => r.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(r => r.status === 'rejected'),
    ).toHaveLength(1);

    const [row] = await db.query(
      'SELECT status FROM sale_return_requests WHERE id = $1',
      [prepare.requestId],
    );

    expect([
      'COMPLETED',
      'CANCELLED',
    ]).toContain(row.status);
  });

});
