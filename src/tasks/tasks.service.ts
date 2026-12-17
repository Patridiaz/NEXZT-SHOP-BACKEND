import { Injectable, Logger } from '@nestjs/common';
import { PaymentService } from '../payment/payment.service';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order, OrderStatus } from '../orders/order.entity';
import { StockAlertsService } from '../products/stock-alerts.service';

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    private readonly stockAlertsService: StockAlertsService,
    private readonly paymentService: PaymentService,
  ) {}

  private reconciliationRunning = false;
  private reconciliationCursor = 0;

  @Cron('*/5 * * * *')
  async handlePaymentReconciliation() {
    if (
      process.env.FLOW_RECONCILIATION_ENABLED !== 'true' ||
      !process.env.FLOW_API_KEY ||
      !process.env.FLOW_SECRET_KEY ||
      !process.env.FLOW_BASE_URL ||
      this.reconciliationRunning
    ) {
      return;
    }

    this.reconciliationRunning = true;

    try {
      const payments = await this.orderRepo.manager.query(
        `SELECT id
         FROM payment_transaction
         WHERE "attemptState" IN (
           'CREATING',
           'ACTIVE',
           'UNKNOWN'
         )
         AND "createdAt" < NOW() - INTERVAL '2 minutes'
         AND id > $1
         ORDER BY id ASC
         LIMIT 10`,
        [this.reconciliationCursor],
      );

      if (!payments.length) {
        this.reconciliationCursor = 0;
        return;
      }

      let evaluated = 0;
      let errors = 0;

      for (const payment of payments) {
        try {
          await this.paymentService.reconcilePayment(
            payment.id,
          );
          evaluated++;
        } catch {
          errors++;
        } finally {
          this.reconciliationCursor = payment.id;
        }
      }

      this.logger.log(
        `Conciliacion: ${evaluated} evaluados, ${errors} errores`,
      );

      if (payments.length < 10) {
        this.reconciliationCursor = 0;
      }
    } catch {
      this.logger.error(
        'Error durante conciliacion de pagos',
      );
    } finally {
      this.reconciliationRunning = false;
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpiredOrders() {
    try {
      const cancelled =
        await this.orderRepo.manager.transaction(
          async manager => {
            const orders = await manager
              .getRepository(Order)
              .createQueryBuilder('o')
              .select(['o.id'])
              .where('o.status = :status', {
                status: OrderStatus.PENDING,
              })
              .andWhere('o.expiresAt < NOW()')
              .andWhere(`
                NOT EXISTS (
                  SELECT 1
                  FROM payment_transaction pt
                  WHERE pt."orderId" = o.id
                  AND (
                    pt."attemptState" <> 'FAILED'
                    OR pt."requiresReview" = true
                    OR pt.status = 'PAGADO'
                  )
                )
              `)
              .orderBy('o.id', 'ASC')
              .take(100)
              .setLock('pessimistic_write')
              .setOnLocked('skip_locked')
              .getMany();

            let count = 0;

            for (const order of orders) {
              const [payment] = await manager.query(
                `SELECT EXISTS (
                  SELECT 1
                  FROM payment_transaction
                  WHERE "orderId" = $1
                  AND (
                    "attemptState" <> 'FAILED'
                    OR "requiresReview" = true
                    OR status = 'PAGADO'
                  )
                ) AS blocked`,
                [order.id],
              );

              if (payment.blocked) {
                continue;
              }

              const result = await manager.update(
                Order,
                {
                  id: order.id,
                  status: OrderStatus.PENDING,
                },
                {
                  status: OrderStatus.CANCELLED,
                  guestAccessTokenHash: null,
                  guestAccessExpiresAt: null,
                },
              );

              count += result.affected || 0;
            }

            return count;
          },
        );

      if (cancelled > 0) {
        this.logger.log(
          `Ordenes expiradas canceladas: ${cancelled}`,
        );
      }
    } catch {
      this.logger.error(
        'Error procesando ordenes expiradas',
      );
    }
  }


  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpiredReturnRequests() {
    try {
      const [result] = await this.orderRepo.manager.query(`
        WITH expired AS (
          SELECT id
          FROM sale_return_requests
          WHERE status = 'PREPARED'
          AND refund_started_at IS NULL
          AND expires_at <= NOW()
          ORDER BY expires_at, id
          LIMIT 100
          FOR UPDATE SKIP LOCKED
        ),
        updated AS (
          UPDATE sale_return_requests r
          SET status = 'EXPIRED',
              updated_at = NOW()
          FROM expired e
          WHERE r.id = e.id
          AND r.status = 'PREPARED'
          AND r.refund_started_at IS NULL
          RETURNING r.id
        )
        SELECT COUNT(*)::int AS total
        FROM updated
      `);

      if (result.total > 0) {
        this.logger.log(
          `Reservas de devolucion expiradas: ${result.total}`,
        );
      }

      return result.total;

    } catch {
      this.logger.error(
        'Error procesando reservas de devolucion expiradas',
      );

      return 0;
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async handlePeriodicStockAlerts() {
    this.logger.log(
      'Ejecutando verificacion periodica de alertas de stock...',
    );

    try {
      const result =
        await this.stockAlertsService.checkAndAlert();

      this.logger.log(
        `Evaluados: ${result.evaluated}, ` +
        `Stock minimo: ${result.lowStockAlerted}, ` +
        `Limite web: ${result.limitMatchAlerted}`,
      );
    } catch {
      this.logger.error(
        'Error durante la verificacion periodica de stock',
      );
    }
  }
}
