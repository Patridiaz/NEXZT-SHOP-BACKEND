import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { MailService } from '../mail/mail.service';
import { Order } from '../orders/order.entity';
import { ProductService } from '../products/products.service';
import { PaymentTransaction } from './PaymentTransaction.entity';
import { PaymentAccessService } from './payment-access.service';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { flowConfig } from './flow-config';

const qa = {
  FLOW_BASE_URL: 'https://sandbox.flow.cl/api',
  FRONTEND_URL: 'https://qa.nextz.cl',
  FRONTEND_SUCCESS_URL: 'https://qa.nextz.cl/checkout/success',
  FLOW_CONFIRM_URL: 'https://api-qa.nextz.cl/payments/confirm',
  FLOW_RETURN_URL: 'https://api-qa.nextz.cl/payments/return',
};
const prod = {
  FLOW_BASE_URL: 'https://www.flow.cl/api',
  FRONTEND_URL: 'https://nextz.cl',
  FRONTEND_SUCCESS_URL: 'https://nextz.cl/checkout/success',
  FLOW_CONFIRM_URL: 'https://api.nextz.cl/payments/confirm',
  FLOW_RETURN_URL: 'https://api.nextz.cl/payments/return',
};

describe('Aislamiento de Flow', () => {
  let app: INestApplication;
  const original = process.env;
  const transaction = jest.fn();

  beforeAll(async () => {
    process.env = { ...original, ...qa, FLOW_API_KEY: 'test', FLOW_SECRET_KEY: 'test' };
    const module = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: [
        PaymentService,
        { provide: getRepositoryToken(Order), useValue: { manager: { transaction } } },
        { provide: getRepositoryToken(PaymentTransaction), useValue: {} },
        { provide: ProductService, useValue: {} },
        { provide: MailService, useValue: {} },
        { provide: PaymentAccessService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });

  beforeEach(() => {
    Object.assign(process.env, qa);
    transaction.mockClear();
  });

  afterAll(async () => {
    process.env = original;
    await app?.close();
  });

  function paymentReturn(token: unknown) {
    return request(app.getHttpServer()).post('/payments/return')
      .send({ token, redirect: 'https://example.invalid' }).redirects(0);
  }

  it.each([qa, prod, {
    ...prod, FRONTEND_URL: 'https://www.nextz.cl',
    FRONTEND_SUCCESS_URL: 'https://www.nextz.cl/checkout/success',
  }])('retorna al origen fijo $FRONTEND_URL', async config => {
    Object.assign(process.env, config);
    const res = await paymentReturn('test_123-ABC').expect(303);
    expect(res.headers.location).toBe(config.FRONTEND_SUCCESS_URL + '?token=test_123-ABC');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    const sandbox = config === qa;
    expect(flowConfig().allowsPaymentUrl('https://sandbox.flow.cl/app')).toBe(sandbox);
    expect(flowConfig().allowsPaymentUrl('https://www.flow.cl/app')).toBe(!sandbox);
    expect(flowConfig().allowsPaymentUrl('https://sandbox.flow.cl.example.invalid')).toBe(false);
  });

  it.each([
    ['Sandbox a producción', { ...prod, FLOW_BASE_URL: qa.FLOW_BASE_URL }],
    ['producción a QA', { FLOW_BASE_URL: prod.FLOW_BASE_URL }],
    ['frontend cruzado', { FRONTEND_URL: prod.FRONTEND_URL }],
    ['confirmación cruzada', { FLOW_CONFIRM_URL: prod.FLOW_CONFIRM_URL }],
    ['retorno API cruzado', { FLOW_RETURN_URL: prod.FLOW_RETURN_URL }],
    ['API Flow externa', { FLOW_BASE_URL: 'https://example.invalid/api' }],
    ['dominio externo', { FRONTEND_SUCCESS_URL: 'https://example.invalid/checkout/success' }],
    ['subdominio falso', { FRONTEND_SUCCESS_URL: 'https://qa.nextz.cl.example.invalid/checkout/success' }],
    ['HTTP', { FRONTEND_SUCCESS_URL: 'http://qa.nextz.cl/checkout/success' }],
    ['credenciales', { FRONTEND_SUCCESS_URL: 'https://x:y@qa.nextz.cl/checkout/success' }],
    ['puerto', { FRONTEND_SUCCESS_URL: 'https://qa.nextz.cl:8443/checkout/success' }],
    ['ruta distinta', { FRONTEND_SUCCESS_URL: qa.FRONTEND_URL + '/otra' }],
    ['query', { FRONTEND_SUCCESS_URL: qa.FRONTEND_SUCCESS_URL + '?token=x' }],
    ['fragmento', { FRONTEND_SUCCESS_URL: qa.FRONTEND_SUCCESS_URL + '#x' }],
  ] as const)('bloquea inicio y retorno ante %s', async (_, changes) => {
    Object.assign(process.env, changes);
    const res = await paymentReturn('test').expect(503);
    expect(res.headers.location).toBeUndefined();
    await request(app.getHttpServer()).post('/payments/create/1').send({}).expect(503);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(Object.keys(qa))('rechaza la ausencia de %s', async field => {
    delete process.env[field];
    await paymentReturn('test').expect(503);
    await request(app.getHttpServer()).post('/payments/create/1').send({}).expect(503);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('no reenvía tokens inválidos', async () => {
    for (const value of [undefined, '', 'a&b', 'a'.repeat(513), ['a', 'b']]) {
      const res = await paymentReturn(value).expect(303);
      expect(res.headers.location).toBe(qa.FRONTEND_SUCCESS_URL + '?paymentError=invalid');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
    }
  });
});
