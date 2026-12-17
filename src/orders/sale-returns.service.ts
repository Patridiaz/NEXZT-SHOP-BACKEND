import { PrepareSaleReturnDto } from './dto/prepare-sale-return.dto';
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

        const [reserved] = await manager.query(
          `SELECT EXISTS (
             SELECT 1
             FROM sale_return_requests
             WHERE id = $1
             OR (
               order_id = $2
               AND status IN (
                 'PREPARED',
                 'REFUND_IN_PROGRESS',
                 'REVIEW'
               )
             )
           ) AS blocked`,
          [requestId, orderId],
        );

        if (reserved.blocked) {
          throw new ConflictException(
            'La venta tiene una reserva o UUID registrado',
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

  async preparePosReturn(
    orderId: number,
    input: PrepareSaleReturnDto,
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
      PrepareSaleReturnDto, input,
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
    const reference = null;

    if (!reason) {
      throw new BadRequestException(
        'Motivo de devolucion invalido',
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
           FROM sale_return_requests
           WHERE id = $1`,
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

          return this.getRequestResult(manager, requestId);
        }

        const [completed] = await manager.query(
          'SELECT id FROM sale_returns WHERE request_id = $1',
          [requestId],
        );

        if (completed) {
          throw new ConflictException(
            'UUID de devolucion ya utilizado',
          );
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
          true,
        );
      },
    );
  }

  async startPosRefund(
    requestId: string,
    adminId: number,
  ) {
    if (
      !Number.isSafeInteger(adminId) ||
      adminId <= 0
    ) {
      throw new ForbiddenException();
    }

    if (
      typeof requestId !== 'string' ||
      requestId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ) {
      throw new BadRequestException('UUID invalido');
    }

    requestId = requestId.toLowerCase();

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

        const [request] = await manager.query(
          `SELECT id, admin_id, status
           FROM sale_return_requests
           WHERE id = $1
           FOR UPDATE`,
          [requestId],
        );

        if (!request || request.admin_id !== adminId) {
          throw new NotFoundException(
            'Solicitud no encontrada',
          );
        }

        if (request.status !== 'PREPARED') {
          throw new ConflictException(
            'Solicitud no disponible para iniciar reembolso',
          );
        }

        const updated = await manager.query(
          `WITH started AS (
             UPDATE sale_return_requests
             SET status = 'REFUND_IN_PROGRESS',
                 refund_started_at = clock_timestamp(),
                 updated_at = clock_timestamp()
             WHERE id = $1
             AND status = 'PREPARED'
             AND refund_started_at IS NULL
             AND expires_at > clock_timestamp()
             RETURNING id
           )
           SELECT id FROM started`,
          [requestId],
        );

        if (!updated.length) {
          throw new ConflictException(
            'Reserva vencida o no disponible',
          );
        }

        return this.getRequestResult(
          manager, requestId,
        );
      },
    );
  }

  async confirmPosRefund(
    requestId: string,
    adminId: number,
    refundConfirmed: boolean,
    refundReference?: string,
    reviewReason?: string,
    evidenceReference?: string,
  ) {
    const recovery = reviewReason !== undefined;

    if (recovery) {
      if (
        typeof reviewReason !== 'string' ||
        !reviewReason.trim() ||
        reviewReason.length > 1000 ||
        typeof evidenceReference !== 'string' ||
        !evidenceReference.trim() ||
        evidenceReference.length > 150
      ) {
        throw new BadRequestException(
          'Motivo y evidencia de revision requeridos',
        );
      }
    } else if (evidenceReference !== undefined) {
      throw new BadRequestException(
        'Evidencia sin revision',
      );
    }
    if (
      !Number.isSafeInteger(adminId) ||
      adminId <= 0
    ) {
      throw new ForbiddenException();
    }

    if (
      typeof requestId !== 'string' ||
      requestId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ) {
      throw new BadRequestException('UUID invalido');
    }

    if (refundConfirmed !== true) {
      throw new BadRequestException(
        'Debe confirmar la devolucion del dinero',
      );
    }

    if (
      refundReference !== undefined &&
      (
        typeof refundReference !== 'string' ||
        refundReference.length > 150
      )
    ) {
      throw new BadRequestException(
        'Referencia invalida',
      );
    }

    const reference = refundReference?.trim() || null;

    requestId = requestId.toLowerCase();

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

        const [request] = await manager.query(
          `SELECT *
           FROM sale_return_requests
           WHERE id = $1
           FOR UPDATE`,
          [requestId],
        );

        if (
          !request ||
          (!recovery && request.admin_id !== adminId)
        ) {
          throw new NotFoundException(
            'Solicitud no encontrada',
          );
        }

        if (request.status === 'COMPLETED') {
          if (request.refund_reference !== reference) {
            throw new ConflictException(
              'Referencia de confirmacion diferente',
            );
          }

          if (recovery) {
            const [event] = await manager.query(
              `SELECT admin_id, reason, evidence_reference
               FROM sale_return_review_events
               WHERE request_id = $1
               AND action = 'CONFIRM_REFUND'
               ORDER BY id DESC
               LIMIT 1`,
              [requestId],
            );

            if (
              !event ||
              event.admin_id !== adminId ||
              event.reason !== reviewReason!.trim() ||
              event.evidence_reference !== evidenceReference!.trim()
            ) {
              throw new ConflictException(
                'Confirmacion administrativa diferente',
              );
            }
          }

          return this.getResult(
            manager,
            request.completed_return_id,
          );
        }

        if (
          request.status !== (
            recovery ? 'REVIEW' : 'REFUND_IN_PROGRESS'
          )
        ) {
          throw new ConflictException(
            'Reembolso no iniciado',
          );
        }

        if (
          request.refund_method !== 'EFECTIVO' &&
          !reference
        ) {
          throw new BadRequestException(
            'Referencia de reembolso requerida',
          );
        }

        const [order] = await manager.query(
          `SELECT id, "orderCode", channel,
                  status, total, "paymentMethod"
           FROM "order"
           WHERE id = $1
           FOR UPDATE`,
          [request.order_id],
        );

        if (
          !order ||
          order.channel !== 'POS' ||
          order.status !== 'PAGADO' ||
          order.paymentMethod !== request.refund_method
        ) {
          throw new ConflictException(
            'Venta original inconsistente',
          );
        }

        const reservedItems = await manager.query(
          `SELECT order_item_id, quantity,
                  restock_quantity, unit_price,
                  unit_cost, sale_kardex_id
           FROM sale_return_request_items
           WHERE request_id = $1
           ORDER BY order_item_id`,
          [requestId],
        );

        if (!reservedItems.length) {
          throw new ConflictException(
            'Reserva sin productos',
          );
        }

        const items = reservedItems.map(item => ({
          orderItemId: item.order_item_id,
          quantity: item.quantity,
          restockQuantity: item.restock_quantity,
        }));

        const result = await this.registerReturn(
          manager,
          order,
          admin,
          {
            requestId,
            requestHash: createHash('sha256')
              .update(JSON.stringify({
                orderId: order.id,
                adminId,
                reason: request.reason,
                refundMethod: request.refund_method,
                reference,
                items,
              }))
              .digest('hex'),
            reason: request.reason,
            reference,
            refundMethod: request.refund_method,
            items,
          },
          false,
          requestId,
        );

        if (
          result.amount !== Number(request.amount) ||
          !('id' in result)
        ) {
          throw new ConflictException(
            'Monto de devolucion inconsistente',
          );
        }

        const finalItems = await manager.query(
          `SELECT order_item_id, quantity,
                  restock_quantity, unit_price,
                  unit_cost, sale_kardex_id
           FROM sale_return_items
           WHERE return_id = $1
           ORDER BY order_item_id`,
          [result.id],
        );

        if (
          JSON.stringify(finalItems) !==
          JSON.stringify(reservedItems)
        ) {
          throw new ConflictException(
            'Detalle de devolucion inconsistente',
          );
        }

        await manager.query(
          `UPDATE sale_return_requests
           SET status = 'COMPLETED',
               refund_reference = $2,
               completed_return_id = $3,
               completed_at = clock_timestamp(),
               updated_at = clock_timestamp()
           WHERE id = $1`,
          [requestId, reference, result.id],
        );

        if (recovery) {
          await manager.query(
            `INSERT INTO sale_return_review_events (
               request_id,
               admin_id,
               admin_email,
               action,
               previous_status,
               new_status,
               reason,
               evidence_reference
             )
             VALUES (
               $1,$2,$3,
               'CONFIRM_REFUND',
               'REVIEW',
               'COMPLETED',
               $4,$5
             )`,
            [
              requestId,
              admin.id,
              admin.email,
              reviewReason!.trim(),
              evidenceReference!.trim(),
            ],
          );
        }

        return result;
      },
    );
  }

  async cancelPosReturnRequest(
    requestId: string,
    adminId: number,
  ) {
    if (
      !Number.isSafeInteger(adminId) ||
      adminId <= 0
    ) {
      throw new ForbiddenException();
    }

    if (
      typeof requestId !== 'string' ||
      requestId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ) {
      throw new BadRequestException('UUID invalido');
    }

    requestId = requestId.toLowerCase();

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

        const [request] = await manager.query(
          `SELECT id, admin_id, status,
                  refund_started_at
           FROM sale_return_requests
           WHERE id = $1
           FOR UPDATE`,
          [requestId],
        );

        if (!request || request.admin_id !== adminId) {
          throw new NotFoundException(
            'Solicitud no encontrada',
          );
        }

        if (request.status === 'CANCELLED') {
          return this.getRequestResult(
            manager, requestId,
          );
        }

        if (
          request.status !== 'PREPARED' ||
          request.refund_started_at !== null
        ) {
          throw new ConflictException(
            'No se puede cancelar esta solicitud',
          );
        }

        await manager.query(
          `UPDATE sale_return_requests
           SET status = 'CANCELLED',
               updated_at = clock_timestamp()
           WHERE id = $1`,
          [requestId],
        );

        return this.getRequestResult(
          manager, requestId,
        );
      },
    );
  }

  async reviewPosRefund(
    requestId: string,
    adminId: number,
    action: 'MARK_REVIEW' | 'CONFIRM_NO_REFUND',
    reason: string,
    evidenceReference?: string,
  ) {
    if (
      !Number.isSafeInteger(adminId) ||
      adminId <= 0 ||
      adminId > 2147483647
    ) {
      throw new ForbiddenException();
    }

    if (
      typeof requestId !== 'string' ||
      requestId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ) {
      throw new BadRequestException('UUID invalido');
    }

    if (
      action !== 'MARK_REVIEW' &&
      action !== 'CONFIRM_NO_REFUND'
    ) {
      throw new BadRequestException('Accion invalida');
    }

    if (
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.length > 1000
    ) {
      throw new BadRequestException(
        'Motivo de revision invalido',
      );
    }

    if (
      evidenceReference !== undefined &&
      (
        typeof evidenceReference !== 'string' ||
        evidenceReference.length > 150
      )
    ) {
      throw new BadRequestException(
        'Referencia de evidencia invalida',
      );
    }

    reason = reason.trim();

    const evidence =
      evidenceReference?.trim() || null;

    if (
      action === 'CONFIRM_NO_REFUND' &&
      !evidence
    ) {
      throw new BadRequestException(
        'Debe registrar evidencia de que no hubo reembolso',
      );
    }

    requestId = requestId.toLowerCase();

    const previousStatus =
      action === 'MARK_REVIEW'
        ? 'REFUND_IN_PROGRESS'
        : 'REVIEW';

    const newStatus =
      action === 'MARK_REVIEW'
        ? 'REVIEW'
        : 'CANCELLED';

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

        const [request] = await manager.query(
          `SELECT id, status, refund_started_at
           FROM sale_return_requests
           WHERE id = $1
           FOR UPDATE`,
          [requestId],
        );

        if (!request) {
          throw new NotFoundException(
            'Solicitud no encontrada',
          );
        }

        if (request.status === newStatus) {
          const [event] = await manager.query(
            `SELECT admin_id, reason, evidence_reference
             FROM sale_return_review_events
             WHERE request_id = $1
             AND action = $2
             ORDER BY id DESC
             LIMIT 1`,
            [requestId, action],
          );

          if (
            event &&
            event.admin_id === adminId &&
            event.reason === reason &&
            event.evidence_reference === evidence
          ) {
            return this.getRequestResult(
              manager, requestId,
            );
          }

          throw new ConflictException(
            'La decision ya fue registrada',
          );
        }

        if (
          request.status !== previousStatus ||
          !request.refund_started_at
        ) {
          throw new ConflictException(
            'Estado incompatible con la revision',
          );
        }

        await manager.query(
          `UPDATE sale_return_requests
           SET status = $2,
               updated_at = clock_timestamp()
           WHERE id = $1`,
          [requestId, newStatus],
        );

        await manager.query(
          `INSERT INTO sale_return_review_events (
             request_id,
             admin_id,
             admin_email,
             action,
             previous_status,
             new_status,
             reason,
             evidence_reference
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            requestId,
            admin.id,
            admin.email,
            action,
            previousStatus,
            newStatus,
            reason,
            evidence,
          ],
        );

        return this.getRequestResult(
          manager, requestId,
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
    prepareOnly = false,
    excludeReservationId: string | null = null,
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
      `SELECT (
         COALESCE((
           SELECT SUM(amount)
           FROM sale_returns
           WHERE order_id = $1
         ), 0)
         +
         COALESCE((
           SELECT SUM(amount)
           FROM sale_return_requests
           WHERE order_id = $1
           AND id IS DISTINCT FROM $2::uuid
           AND status IN (
             'PREPARED',
             'REFUND_IN_PROGRESS',
             'REVIEW'
           )
         ), 0)
       ) AS total`,
      [order.id, excludeReservationId],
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
        `SELECT (
           COALESCE((
             SELECT SUM(quantity)
             FROM sale_return_items
             WHERE order_item_id = $1
           ), 0)
           +
           COALESCE((
             SELECT SUM(i.quantity)
             FROM sale_return_request_items i
             JOIN sale_return_requests r
               ON r.id = i.request_id
             WHERE i.order_item_id = $1
             AND r.id IS DISTINCT FROM $2::uuid
             AND r.status IN (
               'PREPARED',
               'REFUND_IN_PROGRESS',
               'REVIEW'
             )
           ), 0)
         ) AS total`,
        [line.id, excludeReservationId],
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

    if (prepareOnly) {
      await manager.query(
        `INSERT INTO sale_return_requests (
           id, request_hash, order_id,
           admin_id, admin_email, amount,
           reason, refund_method, expires_at
         )
         VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,
           NOW() + INTERVAL '15 minutes'
         )`,
        [
          request.requestId,
          request.requestHash,
          order.id,
          admin.id,
          admin.email,
          amount,
          request.reason,
          request.refundMethod,
        ],
      );

      for (const item of details) {
        await manager.query(
          `INSERT INTO sale_return_request_items (
             request_id, order_item_id,
             quantity, restock_quantity,
             unit_price, unit_cost, sale_kardex_id
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            request.requestId,
            item.orderItemId,
            item.quantity,
            item.restockQuantity,
            item.unitPrice,
            item.unitCost,
            item.saleKardexId,
          ],
        );
      }

      return this.getRequestResult(
        manager, request.requestId,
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

  private async getRequestResult(
    manager: EntityManager,
    requestId: string,
  ) {
    const [header] = await manager.query(
      `SELECT id, order_id, admin_id,
              amount, status, reason,
              refund_method, created_at,
              expires_at, completed_return_id
       FROM sale_return_requests
       WHERE id = $1`,
      [requestId],
    );

    const items = await manager.query(
      `SELECT order_item_id, quantity,
              restock_quantity, unit_price
       FROM sale_return_request_items
       WHERE request_id = $1
       ORDER BY order_item_id`,
      [requestId],
    );

    return {
      requestId: header.id,
      orderId: header.order_id,
      adminId: header.admin_id,
      amount: Number(header.amount),
      status: header.status,
      reason: header.reason,
      refundMethod: header.refund_method,
      createdAt: header.created_at,
      expiresAt: header.expires_at,
      completedReturnId: header.completed_return_id,
      items: items.map(item => ({
        orderItemId: item.order_item_id,
        quantity: item.quantity,
        restockQuantity: item.restock_quantity,
        unitPrice: Number(item.unit_price),
      })),
    };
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
