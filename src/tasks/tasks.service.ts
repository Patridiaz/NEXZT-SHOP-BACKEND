import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { Order, OrderStatus } from '../orders/order.entity';
import { StockAlertsService } from '../products/stock-alerts.service';

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    @InjectRepository(Order)
    private readonly orderRepo: Repository<Order>,
    private readonly stockAlertsService: StockAlertsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpiredOrders() {
    const result = await this.orderRepo.update(
      {
        status: OrderStatus.PENDING,
        expiresAt: LessThan(new Date()),
      },
      {
        status: OrderStatus.CANCELLED,
      },
    );

    if (result.affected) {
      this.logger.log(
        `Ordenes expiradas canceladas: ${result.affected}`,
      );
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
