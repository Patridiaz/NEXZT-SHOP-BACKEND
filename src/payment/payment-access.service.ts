import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  createHash,
  timingSafeEqual,
} from 'node:crypto';
import { Order } from '../orders/order.entity';

@Injectable()
export class PaymentAccessService {
  async assertAccess(
    manager: EntityManager,
    orderId: number,
    userId?: number,
    guestAccessToken?: string,
  ): Promise<void> {
    if (
      !Number.isSafeInteger(orderId) ||
      orderId <= 0
    ) {
      throw new NotFoundException(
        'Orden no encontrada',
      );
    }

    const order = await manager
      .getRepository(Order)
      .createQueryBuilder('o')
      .select(['o.id', 'o.userId'])
      .addSelect('o.guestAccessTokenHash')
      .addSelect('o.guestAccessExpiresAt')
      .where('o.id = :orderId', { orderId })
      .getOne();

    if (!order) {
      throw new NotFoundException(
        'Orden no encontrada',
      );
    }

    if (
      Number.isSafeInteger(userId) &&
      userId! > 0 &&
      order.userId === userId
    ) {
      return;
    }

    if (
      typeof guestAccessToken !== 'string' ||
      !/^[a-f0-9]{64}$/.test(guestAccessToken) ||
      !order.guestAccessTokenHash ||
      !order.guestAccessExpiresAt ||
      order.guestAccessExpiresAt.getTime() <= Date.now()
    ) {
      throw new NotFoundException(
        'Orden no encontrada',
      );
    }

    const providedHash = createHash('sha256')
      .update(guestAccessToken)
      .digest();

    const expectedHash = Buffer.from(
      order.guestAccessTokenHash,
      'hex',
    );

    if (
      providedHash.length !== expectedHash.length ||
      !timingSafeEqual(providedHash, expectedHash)
    ) {
      throw new NotFoundException(
        'Orden no encontrada',
      );
    }
  }
}
