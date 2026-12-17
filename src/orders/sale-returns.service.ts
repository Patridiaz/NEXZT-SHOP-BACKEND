import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { User, UserRole } from '../users/user.entity';
import { KardexService } from '../kardex/kardex.service';
import { KardexMovementType } from '../kardex/enums/kardex-movement-type.enum';
import { CreateSaleReturnDto } from './dto/create-sale-return.dto';

@Injectable()
export class SaleReturnsService {
  constructor(
    private readonly entityManager: EntityManager,
    private readonly kardexService: KardexService,
  ) {}

  async createPosReturn(
    orderId: number,
    input: CreateSaleReturnDto,
    adminId: number,
  ) {
    if (
      !Number.isSafeInteger(adminId) ||
      adminId <= 0
    ) {
      throw new ForbiddenException();
    }

    if (
      !Number.isSafeInteger(orderId) ||
      orderId <= 0 ||
      orderId > 2147483647
    ) {
      throw new BadRequestException(
        'Orden invalida',
      );
    }

    const dto = plainToInstance(
      CreateSaleReturnDto, input,
    );

    if (
      !dto ||
      validateSync(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      }).length
    ) {
      throw new BadRequestException(
        'Solicitud de devolucion invalida',
      );
    }

    const reason = dto.reason.trim();
    const reference =
      dto.refundReference?.trim() || null;

    if (
      !reason ||
      dto.refundConfirmed !== true ||
      (
        dto.refundMethod !== 'EFECTIVO' &&
        !reference
      )
    ) {
      throw new BadRequestException(
        'Confirmacion de devolucion invalida',
      );
    }

    const requestId = dto.requestId.toLowerCase();

    const items = [...dto.items]
      .sort((a, b) => a.orderItemId - b.orderItemId)
      .map(item => ({
        orderItemId: item.orderItemId,
        quantity: item.quantity,
        restockQuantity: item.restockQuantity,
      }));

    if (items.some(
      item => item.restockQuantity > item.quantity,
    )) {
      throw new BadRequestException(
        'Cantidad a reincorporar invalida',
      );
    }

    const requestHash = createHash('sha256')
      .update(JSON.stringify({
        orderId,
        adminId,
        reason,
        refundMethod: dto.refundMethod,
        reference,
        items,
      }))
      .digest('hex');

    return this.entityManager.transaction(
      async manager => {
        const admin = await manager.findOne(User, {
          where: { id: adminId },
          loadEagerRelations: false,
        });

        if (
          !admin ||
          !admin.isActive ||
          admin.role !== UserRole.ADMIN
        ) {
          throw new ForbiddenException();
        }

        await manager.query(
          'SELECT pg_advisory_xact_lock(731206, hashtext($1::text))',
          [requestId],
        );

        const [existing] = await manager.query(
          `SELECT id, order_id, admin_id, request_hash
           FROM sale_returns
           WHERE request_id = $1`,
          [requestId],
        );

        if (existing) {
          if (
            existing.order_id !== orderId ||
            existing.admin_id !== adminId ||
            existing.request_hash !== requestHash
          ) {
            throw new ConflictException(
              'Solicitud de devolucion en conflicto',
            );
          }

          return this.getResult(manager, existing.id);
        }

        const [order] = await manager.query(
          `SELECT id, "orderCode", channel,
                  status, total, "paymentMethod"
           FROM "order"
           WHERE id = $1
           FOR UPDATE`,
          [orderId],
        );

        if (!order) {
          throw new NotFoundException(
            'Venta no encontrada',
          );
        }

        if (
          order.channel !== 'POS' ||
          order.status !== 'PAGADO'
        ) {
          throw new BadRequestException(
            'Se requiere una venta POS pagada',
          );
        }

        if (dto.refundMethod !== order.paymentMethod) {
          throw new BadRequestException(
            'Metodo de devolucion distinto al pago original',
          );
        }

        return this.registerReturn(
          manager,
          order,
          admin,
          {
            requestId,
            requestHash,
            reason,
            reference,
            refundMethod: dto.refundMethod,
            items,
          },
        );
      },
    );
  }

  private async registerReturn(
    manager: EntityManager,
    order: any,
    admin: User,
    request: {
      requestId: string;
      requestHash: string;
      reason: string;
      reference: string | null;
      refundMethod: string;
      items: {
        orderItemId: number;
        quantity: number;
        restockQuantity: number;
      }[];
    },
  ) {
    const [legacy] = await manager.query(
      `SELECT EXISTS (
         SELECT 1 FROM credit_notes
         WHERE order_id = $1
       ) AS blocked`,
      [order.id],
    );

    if (legacy.blocked) {
      throw new ConflictException(
        'Venta con notas de credito anteriores',
      );
    }

    const lines = await manager.query(
      `SELECT id, "productId", quantity, price
       FROM order_item
       WHERE "orderId" = $1
       ORDER BY id`,
      [order.id],
    );

    if (!lines.length) {
      throw new ConflictException(
        'Venta sin detalle comercial',
      );
    }

    const productIds = lines.map(
      line => line.productId,
    );

    if (
      productIds.some(
        id => !Number.isSafeInteger(id) || id <= 0,
      ) ||
      new Set(productIds).size !== productIds.length
    ) {
      throw new ConflictException(
        'Detalle de venta inconsistente',
      );
    }

    const [previous] = await manager.query(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM sale_returns
       WHERE order_id = $1`,
      [order.id],
    );

    const details: {
      orderItemId: number;
      productId: number;
      quantity: number;
      restockQuantity: number;
      unitPrice: number;
      unitCost: number;
      saleKardexId: number;
    }[] = [];

    let amount = 0;

    for (const item of request.items) {
      const line = lines.find(
        row => row.id === item.orderItemId,
      );

      if (!line) {
        throw new BadRequestException(
          'Producto no pertenece a la venta',
        );
      }

      const [returned] = await manager.query(
        `SELECT COALESCE(SUM(quantity), 0) AS total
         FROM sale_return_items
         WHERE order_item_id = $1`,
        [line.id],
      );

      const soldQuantity = Number(line.quantity);
      const returnedQuantity = Number(returned.total);

      if (
        !Number.isSafeInteger(soldQuantity) ||
        !Number.isSafeInteger(returnedQuantity) ||
        returnedQuantity < 0 ||
        returnedQuantity + item.quantity > soldQuantity
      ) {
        throw new ConflictException(
          'Cantidad superior al saldo disponible',
        );
      }

      const movements = await manager.query(
        `SELECT id, quantity, "unitCost",
                "previousStock", "newStock"
         FROM kardex
         WHERE reference = $1
         AND product_id = $2
         AND "movementType" = 'SALIDA_VENTA'`,
        [order.orderCode, line.productId],
      );

      if (
        movements.length !== 1 ||
        Number(movements[0].quantity) !== soldQuantity ||
        movements[0].previousStock -
          movements[0].newStock !== soldQuantity
      ) {
        throw new ConflictException(
          'Movimiento original de Kardex inconsistente',
        );
      }

      const movement = movements[0];
      const unitPrice = Number(line.price);
      const unitCost = Number(movement.unitCost);

      if (
        !Number.isSafeInteger(unitPrice) ||
        unitPrice <= 0 ||
        !Number.isFinite(unitCost) ||
        unitCost < 0
      ) {
        throw new ConflictException(
          'Precio o costo historico invalido',
        );
      }

      amount += unitPrice * item.quantity;

      details.push({
        orderItemId: line.id,
        productId: line.productId,
        quantity: item.quantity,
        restockQuantity: item.restockQuantity,
        unitPrice,
        unitCost,
        saleKardexId: movement.id,
      });
    }

    const paidTotal = Number(order.total);
    const previouslyReturned = Number(previous.total);

    if (
      !Number.isSafeInteger(amount) ||
      amount <= 0 ||
      !Number.isSafeInteger(paidTotal) ||
      !Number.isSafeInteger(previouslyReturned) ||
      previouslyReturned < 0 ||
      amount + previouslyReturned > paidTotal
    ) {
      throw new ConflictException(
        'Monto superior al saldo de la venta',
      );
    }

    const [header] = await manager.query(
      `INSERT INTO sale_returns (
         request_id, request_hash, order_id,
         amount, reason, refund_method,
         refund_reference, admin_id, admin_email
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id`,
      [
        request.requestId,
        request.requestHash,
        order.id,
        amount,
        request.reason,
        request.refundMethod,
        request.reference,
        admin.id,
        admin.email,
      ],
    );

    details.sort(
      (a, b) => a.productId - b.productId,
    );

    for (const item of details) {
      let returnKardexId: number | null = null;

      if (item.restockQuantity > 0) {
        const movement =
          await this.kardexService.registerMovement(
            {
              productId: item.productId,
              movementType:
                KardexMovementType.DEVOLUCION_CLIENTE,
              quantity: item.restockQuantity,
              unitCost: item.unitCost,
              reference: `#RET-${request.requestId}`,
              notes: `Devolucion venta ${order.orderCode}`,
              userId: admin.id,
            },
            {
              manager,
              preserveProductCost: true,
            },
          );

        returnKardexId = movement.id;
      }

      await manager.query(
        `INSERT INTO sale_return_items (
           return_id, order_item_id,
           quantity, restock_quantity,
           unit_price, unit_cost,
           sale_kardex_id, return_kardex_id
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          header.id,
          item.orderItemId,
          item.quantity,
          item.restockQuantity,
          item.unitPrice,
          item.unitCost,
          item.saleKardexId,
          returnKardexId,
        ],
      );
    }

    return this.getResult(manager, header.id);
  }

  private async getResult(
    manager: EntityManager,
    returnId: number,
  ) {
    const [header] = await manager.query(
      `SELECT id, order_id, request_id,
              amount, reason, refund_method,
              refund_reference, admin_id, created_at
       FROM sale_returns
       WHERE id = $1`,
      [returnId],
    );

    const items = await manager.query(
      `SELECT order_item_id, quantity,
              restock_quantity, unit_price,
              return_kardex_id
       FROM sale_return_items
       WHERE return_id = $1
       ORDER BY order_item_id`,
      [returnId],
    );

    return {
      id: header.id,
      orderId: header.order_id,
      requestId: header.request_id,
      amount: Number(header.amount),
      reason: header.reason,
      refundMethod: header.refund_method,
      refundReference: header.refund_reference,
      adminId: header.admin_id,
      createdAt: header.created_at,
      items: items.map(item => ({
        orderItemId: item.order_item_id,
        quantity: item.quantity,
        restockQuantity: item.restock_quantity,
        unitPrice: Number(item.unit_price),
        returnKardexId: item.return_kardex_id,
      })),
    };
  }
}
