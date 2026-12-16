import { Injectable, HttpException, Logger, HttpStatus } from '@nestjs/common';
import axios from 'axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { Order, OrderStatus } from 'src/orders/order.entity';
import {
  PaymentTransaction,
  PaymentAttemptState,
} from './PaymentTransaction.entity';
import { PaymentAccessService } from './payment-access.service';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { buildSignature } from './flow.utils';
import { ProductService } from 'src/products/products.service';
import { MailService } from 'src/mail/mail.service';

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);
  private baseUrl = process.env.FLOW_BASE_URL!;
  private apiKey = process.env.FLOW_API_KEY!;
  private secretKey = process.env.FLOW_SECRET_KEY!;
  private confirmUrl = process.env.FLOW_CONFIRM_URL!;

  constructor(
    @InjectRepository(PaymentTransaction) private transactionRepo: Repository<PaymentTransaction>,
    @InjectRepository(Order) private orderRepo: Repository<Order>,
    private readonly productService: ProductService,
    private readonly mailService: MailService,
    private readonly paymentAccessService: PaymentAccessService,
  ) { }

  private buildSignature(params: Record<string, string>): string {
    return buildSignature(params, this.secretKey);
  }

  async createPayment(
    orderId: number,
    userId?: number,
    guestAccessToken?: string,
  ) {
    if (
      !this.apiKey ||
      !this.secretKey ||
      !this.baseUrl ||
      !this.confirmUrl ||
      !process.env.FLOW_RETURN_URL
    ) {
      throw new ServiceUnavailableException(
        'Servicio de pagos no disponible',
      );
    }

    if (
      ![
        'https://www.flow.cl/api',
        'https://sandbox.flow.cl/api',
      ].includes(this.baseUrl)
    ) {
      throw new ServiceUnavailableException(
        'Configuracion de pagos invalida',
      );
    }

    const attempt = await this.orderRepo.manager.transaction(
      async manager => {
        const order = await manager.findOne(Order, {
          where: { id: orderId },
          loadEagerRelations: false,
          lock: { mode: 'pessimistic_write' },
        });

        if (!order) {
          throw new NotFoundException('Orden no encontrada');
        }

        await this.paymentAccessService.assertAccess(
          manager,
          orderId,
          userId,
          guestAccessToken,
        );

        if (
          order.channel !== 'WEB' ||
          order.status !== OrderStatus.PENDING
        ) {
          throw new BadRequestException(
            'La orden no admite pagos',
          );
        }

        if (
          !order.expiresAt ||
          order.expiresAt.getTime() <= Date.now()
        ) {
          throw new BadRequestException(
            'La orden ha expirado',
          );
        }

        const repo = manager.getRepository(
          PaymentTransaction,
        );

        const review = await repo.findOne({
          where: {
            orderId,
            requiresReview: true,
          },
          loadEagerRelations: false,
        });

        if (review) {
          throw new ConflictException(
            'La orden tiene pagos pendientes de revision',
          );
        }

        const existing = await repo.findOne({
          where: {
            orderId,
            attemptState: In([
              PaymentAttemptState.CREATING,
              PaymentAttemptState.ACTIVE,
              PaymentAttemptState.UNKNOWN,
              PaymentAttemptState.REVIEW,
              PaymentAttemptState.PROCESSED,
            ]),
          },
        });

        if (existing) {
          if (
            existing.attemptState === PaymentAttemptState.ACTIVE &&
            existing.token &&
            existing.paymentUrl
          ) {
            return {
              existing: true as const,
              paymentUrl: existing.paymentUrl,
              token: existing.token,
            };
          }

          throw new ConflictException(
            'Existe un pago en proceso o pendiente de revision',
          );
        }

        const amount = Number(order.total);

        if (
          !Number.isSafeInteger(amount) ||
          amount <= 0 ||
          amount > 99999999
        ) {
          throw new BadRequestException(
            'Monto de pago invalido',
          );
        }

        const fullOrder = await manager.findOne(Order, {
          where: { id: orderId },
          relations: ['user'],
          loadEagerRelations: false,
        });

        const email =
          fullOrder?.user?.email || order.guestEmail;

        if (!email) {
          throw new BadRequestException(
            'Correo del comprador no disponible',
          );
        }

        const transaction = repo.create({
          orderId,
          status: OrderStatus.PENDING,
          amount,
          currency: 'CLP',
          commerceOrder: `order-${orderId}-${randomUUID()}`,
          attemptState: PaymentAttemptState.CREATING,
        });

        const saved = await repo.save(transaction);

        return {
          existing: false as const,
          transactionId: saved.id,
          commerceOrder: saved.commerceOrder!,
          amount,
          email,
        };
      },
    );

    if (attempt.existing) {
      return {
        paymentUrl: attempt.paymentUrl,
        token: attempt.token,
      };
    }

    const params: Record<string, string> = {
      apiKey: this.apiKey,
      commerceOrder: attempt.commerceOrder,
      subject: `Pago por orden #${orderId}`,
      amount: String(attempt.amount),
      currency: 'CLP',
      email: attempt.email,
      urlConfirmation: this.confirmUrl,
      urlReturn: process.env.FLOW_RETURN_URL!,
    };

    try {
      const signature = this.buildSignature(params);

      const body = new URLSearchParams({
        ...params,
        s: signature,
      }).toString();

      const { data } = await axios.post(
        `${this.baseUrl}/payment/create`,
        body,
        {
          timeout: 15000,
          maxRedirects: 0,
          headers: {
            'Content-Type':
              'application/x-www-form-urlencoded',
          },
        },
      );

      if (
        typeof data?.token !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,512}$/.test(data.token) ||
        typeof data.url !== 'string' ||
        !['number', 'string'].includes(typeof data.flowOrder) ||
        !/^[1-9][0-9]*$/.test(String(data.flowOrder)) ||
        !Number.isSafeInteger(Number(data.flowOrder))
      ) {
        throw new Error('Respuesta Flow invalida');
      }

      const paymentUrl = new URL(data.url);

      if (
        paymentUrl.protocol !== 'https:' ||
        paymentUrl.username ||
        paymentUrl.password ||
        paymentUrl.port ||
        !['www.flow.cl', 'flow.cl', 'sandbox.flow.cl']
          .includes(paymentUrl.hostname)
      ) {
        throw new Error('URL de pago invalida');
      }

      paymentUrl.searchParams.set(
        'token',
        data.token,
      );

      const result = await this.transactionRepo.update(
        {
          id: attempt.transactionId,
          attemptState: PaymentAttemptState.CREATING,
        },
        {
          token: data.token,
          flowOrder: String(data.flowOrder),
          paymentUrl: paymentUrl.toString(),
          attemptState: PaymentAttemptState.ACTIVE,
        },
      );

      if (result.affected !== 1) {
        throw new Error('Estado de intento inesperado');
      }

      return {
        paymentUrl: paymentUrl.toString(),
        token: data.token,
      };
    } catch {
      await this.transactionRepo.update(
        {
          id: attempt.transactionId,
          attemptState: PaymentAttemptState.CREATING,
        },
        {
          attemptState: PaymentAttemptState.UNKNOWN,
          requiresReview: true,
          reviewReason: 'Respuesta de creacion no verificable',
        },
      );

      this.logger.error(
        `Intento de pago requiere revision: ${attempt.transactionId}`,
      );

      throw new ServiceUnavailableException(
        'No fue posible verificar la creacion del pago. No intentes pagar nuevamente.',
      );
    }
  }

  async confirmPayment(body: { token: string }) {
    const token = body?.token;

    if (
      typeof token !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,512}$/.test(token)
    ) {
      throw new BadRequestException(
        'Token de pago invalido',
      );
    }

    let local = await this.transactionRepo.findOne({
      where: { token },
      loadEagerRelations: false,
    });

    const paymentData =
      await this.getPaymentDetails(token);

    if (!local) {
      local = await this.transactionRepo.findOne({
        where: {
          commerceOrder: paymentData.commerceOrder,
        },
        loadEagerRelations: false,
      });
    }

    if (!local) {
      throw new NotFoundException(
        'Transaccion no encontrada',
      );
    }

    return this.processVerifiedPayment(
      local,
      paymentData,
      token,
    );
  }

  private async processVerifiedPayment(
    local: PaymentTransaction,
    paymentData: any,
    verifiedToken?: string,
  ) {
    const result = await this.orderRepo.manager.transaction(
      async manager => {
        const order = await manager.findOne(Order, {
          where: { id: local.orderId },
          loadEagerRelations: false,
          lock: { mode: 'pessimistic_write' },
        });

        if (!order) {
          throw new NotFoundException(
            'Orden no encontrada',
          );
        }

        const repo = manager.getRepository(
          PaymentTransaction,
        );

        const tx = await repo.findOne({
          where: {
            id: local.id,
            orderId: order.id,
          },
          lock: { mode: 'pessimistic_write' },
          loadEagerRelations: false,
        });

        if (!tx) {
          throw new NotFoundException(
            'Transaccion no encontrada',
          );
        }

        if (
          verifiedToken &&
          tx.token &&
          tx.token !== verifiedToken
        ) {
          throw new BadRequestException(
            'Token no corresponde a la transaccion',
          );
        }

        const matches =
          tx.commerceOrder === paymentData.commerceOrder &&
          (
            tx.flowOrder === String(paymentData.flowOrder) ||
            (
              tx.flowOrder === null &&
              [
                PaymentAttemptState.CREATING,
                PaymentAttemptState.UNKNOWN,
              ].includes(tx.attemptState)
            )
          ) &&
          Number.isSafeInteger(Number(paymentData.flowOrder)) &&
          Number(paymentData.flowOrder) > 0 &&
          Number(tx.amount) === Number(paymentData.amount) &&
          Number(order.total) === Number(tx.amount) &&
          tx.currency === 'CLP' &&
          paymentData.currency === 'CLP';

        if (!matches) {
          tx.requiresReview = true;
          tx.reviewReason =
            'Datos de pago no coinciden con la transaccion local';

          if (tx.attemptState !== PaymentAttemptState.PROCESSED) {
            tx.attemptState = PaymentAttemptState.REVIEW;
          }

          await repo.save(tx);

          return { state: 'review' as const };
        }

        if (verifiedToken && !tx.token) {
          tx.token = verifiedToken;
        }

        if (
          tx.attemptState === PaymentAttemptState.PROCESSED
        ) {
          await repo.save(tx);
          return { state: 'already-processed' as const };
        }

        if (
          tx.status === OrderStatus.PAID &&
          paymentData.status !== 2
        ) {
          return { state: 'review' as const };
        }

        if (!tx.flowOrder) {
          tx.flowOrder = String(paymentData.flowOrder);
        }

        if (
          tx.attemptState === PaymentAttemptState.FAILED &&
          paymentData.status === 1
        ) {
          return { state: 'ignored' as const };
        }

        tx.providerStatus = paymentData.status;

        if (paymentData.status === 1) {
          await repo.save(tx);
          return { state: 'pending' as const };
        }

        if ([3, 4].includes(paymentData.status)) {
          tx.status = OrderStatus.CANCELLED;
          tx.attemptState = PaymentAttemptState.FAILED;
          tx.requiresReview = false;
          tx.reviewReason = null;

          await repo.save(tx);

          return { state: 'failed' as const };
        }

        tx.confirmedAt = tx.confirmedAt || new Date();
        tx.status = OrderStatus.PAID;

        if (
          order.status !== OrderStatus.PENDING ||
          order.channel !== 'WEB'
        ) {
          tx.attemptState = PaymentAttemptState.REVIEW;
          tx.requiresReview = true;
          tx.reviewReason =
            'Pago recibido para una orden no pendiente';

          await repo.save(tx);

          return { state: 'review' as const };
        }

        const [otherPayment] = await manager.query(
          `SELECT EXISTS (
            SELECT 1
            FROM payment_transaction
            WHERE "orderId" = $1
              AND id <> $2
              AND (
                "attemptState" <> 'FAILED'
                OR "requiresReview" = true
                OR status = 'PAGADO'
              )
          ) AS blocked`,
          [order.id, tx.id],
        );

        if (otherPayment.blocked) {
          tx.attemptState = PaymentAttemptState.REVIEW;
          tx.requiresReview = true;
          tx.reviewReason =
            'Pago recibido con otros intentos pendientes de revision';

          await repo.save(tx);

          return { state: 'review' as const };
        }

        const fullOrder = await manager.findOne(Order, {
          where: { id: order.id },
          relations: [
            'items',
            'items.product',
            'user',
          ],
        });

        if (!fullOrder?.items?.length) {
          tx.attemptState = PaymentAttemptState.REVIEW;
          tx.requiresReview = true;
          tx.reviewReason = 'Orden sin productos';

          await repo.save(tx);

          return { state: 'review' as const };
        }

        await manager.query(
          'SAVEPOINT payment_inventory',
        );

        try {
          await this.productService.deductStock(
            fullOrder.items,
            manager,
            order.orderCode || String(order.id),
          );
        } catch {
          await manager.query(
            'ROLLBACK TO SAVEPOINT payment_inventory',
          );

          await manager.query(
            'RELEASE SAVEPOINT payment_inventory',
          );

          tx.attemptState = PaymentAttemptState.REVIEW;
          tx.requiresReview = true;
          tx.reviewReason =
            'Pago confirmado; inventario pendiente de revision';

          await repo.save(tx);

          return { state: 'review' as const };
        }

        await manager.query(
          'RELEASE SAVEPOINT payment_inventory',
        );

        await manager.update(
          Order,
          order.id,
          { status: OrderStatus.PAID },
        );

        tx.attemptState = PaymentAttemptState.PROCESSED;
        tx.processedAt = new Date();
        tx.requiresReview = false;
        tx.reviewReason = null;

        await repo.save(tx);

        return {
          state: 'processed' as const,
          email: fullOrder.user?.email ||
            fullOrder.guestEmail,
          name: fullOrder.user?.name || 'Cliente',
          orderCode: order.orderCode,
          total: Number(order.total),
          productIds: fullOrder.items.map(
            item => item.product.id,
          ),
        };
      },
    );

    if (result.state === 'processed') {
      await this.productService
        .checkStockAlerts(result.productIds)
        .catch(() => {
          this.logger.warn(
            'No se pudieron evaluar alertas de stock',
          );
        });

      if (result.email) {
        await this.mailService.sendOrderPaidEmail(
          result.email,
          result.name,
          result.orderCode,
          result.total,
        ).catch(() => {
          this.logger.warn(
            'No se pudo enviar confirmacion de compra',
          );
        });
      }
    }

    return {
      message: 'OK',
      state: result.state,
    };
  }

  async getPaymentDetails(token: string) {
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > 512 ||
      !/^[a-zA-Z0-9_-]+$/.test(token)
    ) {
      throw new BadRequestException(
        'Token de pago invalido',
      );
    }

    if (
      !this.apiKey ||
      !this.secretKey ||
      !this.baseUrl
    ) {
      throw new ServiceUnavailableException(
        'Servicio de pagos no disponible',
      );
    }

    if (
      ![
        'https://www.flow.cl/api',
        'https://sandbox.flow.cl/api',
      ].includes(this.baseUrl)
    ) {
      throw new ServiceUnavailableException(
        'Configuracion de pagos invalida',
      );
    }

    try {
      const params = {
        apiKey: this.apiKey,
        token,
      };

      const signature = this.buildSignature(params);

      const url = new URL(
        `${this.baseUrl}/payment/getStatus`,
      );

      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        !['www.flow.cl', 'sandbox.flow.cl', 'flow.cl']
          .includes(url.hostname)
      ) {
        throw new Error('Configuracion Flow invalida');
      }

      url.searchParams.set('apiKey', params.apiKey);
      url.searchParams.set('token', params.token);
      url.searchParams.set('s', signature);

      const { data } = await axios.get(
        url.toString(),
        {
          timeout: 15000,
          maxRedirects: 0,
        },
      );

      if (
        !data ||
        typeof data !== 'object' ||
        ![1, 2, 3, 4].includes(data.status) ||
        typeof data.commerceOrder !== 'string' ||
        data.flowOrder == null ||
        typeof data.currency !== 'string' ||
        !['number', 'string'].includes(typeof data.amount) ||
        String(data.amount).trim() === '' ||
        !Number.isFinite(Number(data.amount)) ||
        Number(data.amount) <= 0
      ) {
        throw new Error('Respuesta Flow invalida');
      }

      return data;
    } catch {
      this.logger.error(
        'No fue posible verificar el estado de un pago',
      );

      throw new ServiceUnavailableException(
        'No fue posible consultar el estado del pago',
      );
    }
  }

  private async getPaymentByCommerceId(
    commerceId: string,
  ) {
    if (
      typeof commerceId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(commerceId)
    ) {
      throw new BadRequestException(
        'Referencia comercial invalida',
      );
    }

    if (
      !this.apiKey ||
      !this.secretKey ||
      !this.baseUrl
    ) {
      throw new ServiceUnavailableException(
        'Servicio de pagos no disponible',
      );
    }

    if (
      ![
        'https://www.flow.cl/api',
        'https://sandbox.flow.cl/api',
      ].includes(this.baseUrl)
    ) {
      throw new ServiceUnavailableException(
        'Configuracion de pagos invalida',
      );
    }

    try {
      const url = new URL(
        `${this.baseUrl}/payment/getStatusByCommerceId`,
      );

      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.port ||
        !['www.flow.cl', 'sandbox.flow.cl', 'flow.cl']
          .includes(url.hostname)
      ) {
        throw new Error('Configuracion Flow invalida');
      }

      const params = {
        apiKey: this.apiKey,
        commerceId,
      };

      url.searchParams.set('apiKey', params.apiKey);
      url.searchParams.set('commerceId', commerceId);
      url.searchParams.set(
        's',
        this.buildSignature(params),
      );

      const { data } = await axios.get(
        url.toString(),
        {
          timeout: 15000,
          maxRedirects: 0,
        },
      );

      if (
        !data ||
        typeof data !== 'object' ||
        ![1, 2, 3, 4].includes(data.status) ||
        data.commerceOrder !== commerceId ||
        !Number.isSafeInteger(Number(data.flowOrder)) ||
        Number(data.flowOrder) <= 0 ||
        typeof data.currency !== 'string' ||
        !['number', 'string'].includes(typeof data.amount) ||
        !Number.isSafeInteger(Number(data.amount)) ||
        Number(data.amount) <= 0
      ) {
        throw new Error('Respuesta Flow invalida');
      }

      return data;
    } catch {
      throw new ServiceUnavailableException(
        'No fue posible conciliar el pago',
      );
    }
  }

  async reconcilePayment(transactionId: number) {
    const tx = await this.transactionRepo.findOne({
      where: { id: transactionId },
      loadEagerRelations: false,
    });

    if (!tx) {
      throw new NotFoundException(
        'Transaccion no encontrada',
      );
    }

    if (
      tx.attemptState === PaymentAttemptState.PROCESSED ||
      tx.attemptState === PaymentAttemptState.FAILED ||
      tx.attemptState === PaymentAttemptState.REVIEW
    ) {
      return {
        message: 'OK',
        state: 'skipped',
      };
    }

    if (
      tx.attemptState === PaymentAttemptState.CREATING &&
      Date.now() - tx.createdAt.getTime() < 120000
    ) {
      return {
        message: 'OK',
        state: 'creating',
      };
    }

    if (
      ![
        'https://www.flow.cl/api',
        'https://sandbox.flow.cl/api',
      ].includes(this.baseUrl)
    ) {
      throw new ServiceUnavailableException(
        'Configuracion de pagos invalida',
      );
    }

    if (tx.token) {
      return this.confirmPayment({
        token: tx.token,
      });
    }

    if (!tx.commerceOrder) {
      throw new BadRequestException(
        'Referencia comercial no disponible',
      );
    }

    const paymentData =
      await this.getPaymentByCommerceId(
        tx.commerceOrder,
      );

    return this.processVerifiedPayment(
      tx,
      paymentData,
    );
  }

  async getPublicPaymentStatus(token: string) {
    if (
      typeof token !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,512}$/.test(token)
    ) {
      throw new NotFoundException(
        'Transaccion no encontrada',
      );
    }

    const tx = await this.transactionRepo.findOne({
      where: { token },
      loadEagerRelations: false,
    });

    if (!tx) {
      throw new NotFoundException(
        'Transaccion no encontrada',
      );
    }

    const order = await this.orderRepo.findOne({
      where: { id: tx.orderId },
      loadEagerRelations: false,
    });

    if (!order) {
      throw new NotFoundException(
        'Transaccion no encontrada',
      );
    }

    let status = 1;

    if (
      tx.attemptState === PaymentAttemptState.PROCESSED &&
      tx.status === OrderStatus.PAID &&
      order.status === OrderStatus.PAID &&
      !tx.requiresReview &&
      tx.processedAt
    ) {
      status = 2;
    } else if (
      tx.attemptState === PaymentAttemptState.FAILED &&
      !tx.requiresReview &&
      [3, 4].includes(tx.providerStatus!)
    ) {
      status = tx.providerStatus!;
    }

    return {
      status,
      requiresReview: tx.requiresReview,
      processed: status === 2,
    };
  }

  async getTransactionByToken(token: string) {
    return this.transactionRepo.findOne({
      where: { token },
      relations: ['order', 'order.items', 'order.items.product'],
    });
  }
}