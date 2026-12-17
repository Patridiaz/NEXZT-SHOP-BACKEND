import { ConflictException } from '@nestjs/common';
import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager } from 'typeorm';
import { DeliveryStatus, Order, OrderStatus, OrderChannel, PaymentMethod } from './order.entity';
import { OrderItem } from './order-item.entity';
import { CreditNote } from './credit-note.entity';
import { CartService } from '../cart/cart.service';
import { User, UserRole } from '../users/user.entity'; // ✅ Importamos UserRole
import { CartItem } from 'src/cart/cart.entity';
import { Product } from 'src/products/product.entity';
import { CreateOrderDto, CreatePosOrderDto } from './dto/create-order.dto';
import { Kardex } from 'src/kardex/kardex.entity';
import { KardexMovementType } from 'src/kardex/enums/kardex-movement-type.enum';
import { Region } from 'src/locations/region.entity';
import { Commune } from 'src/locations/commune.entity';
import { MailService } from 'src/mail/mail.service';
import { StockAlertsService } from 'src/products/stock-alerts.service';
import * as bcrypt from 'bcrypt';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import * as path from 'path';
import * as fs from 'fs';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const PDFDocument = require('pdfkit');

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order)
    private ordersRepo: Repository<Order>,
    private cartService: CartService,
    private entityManager: EntityManager,
    @InjectRepository(Region) private regionRepo: Repository<Region>,
    @InjectRepository(Commune) private communeRepo: Repository<Commune>,
    @InjectRepository(CreditNote) private creditNoteRepo: Repository<CreditNote>,
    private mailService: MailService,
    private stockAlertsService: StockAlertsService,
  ) { }

  async createOrder(
    dto: CreateOrderDto,
    userId?: number,
  ) {
    return this.entityManager.transaction(async transactionalEntityManager => {

      let cartItems: { product: Product; quantity: number }[];
      let user: User | null = null;

      if (!userId && !dto.guestEmail) {
        throw new BadRequestException(
          'El correo del comprador es obligatorio',
        );
      }

      if (!dto.shippingAddress?.trim()) {
        throw new BadRequestException(
          'La direccion de envio es obligatoria',
        );
      }

      // =================================================================
      // 1. IDENTIFICACIÓN DE USUARIO Y CARGA DE CARRITO
      // =================================================================

      // CASO A: Usuario ya logueado (Viene con Token/ID)
      if (userId) {
        user = await transactionalEntityManager.findOneBy(User, { id: userId });
        if (!user || !user.isActive) throw new NotFoundException('Usuario no encontrado.');

        // Carga carrito desde base de datos
        const userCart = await transactionalEntityManager.find(CartItem, {
          where: { user: { id: userId } },
          relations: ['product']
        });
        cartItems = userCart;
      }

      // CASO B: Invitado que quiere CREAR CUENTA (Viene Password + Email)
      else if (dto.password && dto.guestEmail) {
        // 1. Validar si el correo ya existe
        const existingUser = await transactionalEntityManager.findOneBy(User, { email: dto.guestEmail });
        if (existingUser) {
          throw new BadRequestException('El correo ya está registrado. Por favor inicia sesión.');
        }

        // 2. Crear usuario nuevo
        const newUser = new User();
        newUser.email = dto.guestEmail;
        newUser.password = await bcrypt.hash(dto.password, 10); // Hashear password
        newUser.name = dto.fullName || 'Usuario';
        newUser.rut = dto.rut || null;
        newUser.phone = dto.phone || null;
        newUser.role = UserRole.CUSTOMER;

        // 3. Guardar usuario (dentro de la transacción)
        user = await transactionalEntityManager.save(newUser);

        // 4. Cargar items del carrito desde el DTO (payload)
        cartItems = await this.getProductsFromDto(dto, transactionalEntityManager);
      }

      // CASO C: Invitado Puro (Sin Password)
      else {
        // Cargar items del carrito desde el DTO (payload)
        cartItems = await this.getProductsFromDto(dto, transactionalEntityManager);
      }

      if (cartItems.length === 0) throw new BadRequestException('El carrito está vacío.');

      // =================================================================
      // 2. VALIDACIÓN DE STOCK
      // =================================================================
      const groupedItems = new Map<
        number,
        { product: Product; quantity: number }
      >();

      for (const item of cartItems) {
        if (
          !item.product ||
          !Number.isSafeInteger(item.quantity) ||
          item.quantity <= 0
        ) {
          throw new BadRequestException(
            'Cantidad o producto invalido',
          );
        }

        const existing = groupedItems.get(item.product.id);
        const quantity =
          (existing?.quantity || 0) + item.quantity;

        if (quantity > 10000) {
          throw new BadRequestException(
            'Cantidad maxima excedida',
          );
        }

        groupedItems.set(item.product.id, {
          product: item.product,
          quantity,
        });
      }

      cartItems = [...groupedItems.values()]
        .sort((a, b) => a.product.id - b.product.id);

      if (cartItems.length > 200) {
        throw new BadRequestException(
          'Demasiados productos en el pedido',
        );
      }

      for (const item of cartItems) {
        const product =
          await transactionalEntityManager.findOne(Product, {
            where: { id: item.product.id },
            loadEagerRelations: false,
            lock: { mode: 'pessimistic_write' },
          });

        if (!product) {
          throw new BadRequestException(`Producto '${item.product.name}' no encontrado.`);
        }

        if (!product.isVisible) {
          throw new BadRequestException(
            'Producto no disponible para venta online',
          );
        }

        item.product = product;

        if (product.purchaseLimit && item.quantity > product.purchaseLimit) {
          throw new BadRequestException(
            `No puedes comprar más de ${product.purchaseLimit} unidades de '${product.name}'.`,
          );
        }

        const orderWebStockAvailable = (product.maxStock !== null && product.maxStock !== undefined)
          ? Math.min(product.stock, product.maxStock)
          : product.stock;

        if (item.quantity > orderWebStockAvailable) {
          throw new BadRequestException(`Stock disponible en la tienda web insuficiente para '${product.name}' (Máximo web disponible: ${orderWebStockAvailable}).`);
        }
      }

      // =================================================================
      // 3. CREAR ITEMS DE LA ORDEN
      // =================================================================
      const orderItems = cartItems.map(item => {
        const orderItem = new OrderItem();
        orderItem.product = item.product;
        orderItem.quantity = item.quantity;
        const regularPrice = Number(item.product.price);
        const offerPrice = Number(item.product.offerPrice || 0);

        if (
          !Number.isSafeInteger(regularPrice) ||
          regularPrice <= 0 ||
          !Number.isSafeInteger(offerPrice) ||
          offerPrice < 0
        ) {
          throw new BadRequestException(
            'El producto tiene un precio invalido',
          );
        }

        orderItem.price = offerPrice > 0
          ? offerPrice
          : regularPrice;
        return orderItem;
      });

      // =================================================================
      // 4. CALCULAR TOTALES
      // =================================================================
      const subtotal = orderItems.reduce((sum, item) => sum + (Number(item.price) * item.quantity), 0);

      const order = new Order();
      order.items = orderItems;
      order.status = OrderStatus.PENDING;

      const expiresAt = new Date();
      expiresAt.setMinutes(expiresAt.getMinutes() + 30);
      order.expiresAt = expiresAt;

      // =================================================================
      // 5. ASIGNAR REGIÓN, COMUNA Y ENVÍO
      // =================================================================
      let shippingCost = 0;

      if (dto.regionName) {
        const region = await this.regionRepo.findOneBy({ name: dto.regionName });
        if (region) order.region = region;
      }

      if (dto.communeName) {
        const commune = await this.communeRepo.findOneBy({ name: dto.communeName });
        if (!commune) {
          throw new BadRequestException(`La comuna '${dto.communeName}' no es válida.`);
        }
        order.commune = commune;

        // Lógica de Cobro: Si es NULL es Starken ($0), si tiene número es Tarifa Fija.
        if (commune.fixedShippingCost !== null) {
          shippingCost = Number(commune.fixedShippingCost);
        }
      }

      order.shippingCost = shippingCost;
      order.total = subtotal + shippingCost;

      if (
        !Number.isSafeInteger(order.total) ||
        order.total <= 0 ||
        order.total > 99999999
      ) {
        throw new BadRequestException(
          'Monto total del pedido invalido',
        );
      }

      // =================================================================
      // 6. ASIGNAR USUARIO A LA ORDEN
      // =================================================================
      order.shippingAddress = dto.shippingAddress!; // Siempre guardamos la dirección escrita

      if (user) {
        // Si hay usuario (Logueado o Recién Creado)
        order.user = user;
        order.userId = user.id; // Vinculación
        order.guestEmail = null; // No es guest puro
      } else {
        // Invitado puro
        order.user = null;
        order.userId = null;
        order.guestEmail = dto.guestEmail!;
      }

      // Credencial para pedidos sin sesion autenticada.
      const guestAccessToken = !userId
        ? randomBytes(32).toString('hex')
        : null;

      if (guestAccessToken) {
        order.guestAccessTokenHash = createHash('sha256')
          .update(guestAccessToken)
          .digest('hex');

        order.guestAccessExpiresAt = new Date(
          Date.now() + 30 * 60 * 1000,
        );
      }

      // Guardar Orden
      const savedOrder = await transactionalEntityManager.save(order);

      // Generar código de pedido con prefijo
      savedOrder.orderCode = `NEXTZ-${String(savedOrder.id).padStart(6, '0')}`;
      await transactionalEntityManager.save(savedOrder);

      // Si era usuario logueado, limpiamos su carrito de BD
      if (userId) {
        await transactionalEntityManager.delete(CartItem, { user: { id: userId } });
      }

      return {
        id: savedOrder.id,
        orderCode: savedOrder.orderCode,
        total: savedOrder.total,
        shippingCost: savedOrder.shippingCost,
        status: savedOrder.status,
        expiresAt: savedOrder.expiresAt,
        createdAt: savedOrder.createdAt,
        items: orderItems.map(item => ({
          product: {
            id: item.product.id,
            name: item.product.name,
            imageUrl: item.product.imageUrl,
          },
          quantity: item.quantity,
          price: item.price,
        })),
        ...(guestAccessToken
          ? { guestAccessToken }
          : {}),
      };
    });
  }

  // ✅ Helper privado para no repetir código de lectura del carrito de invitado
  private async getProductsFromDto(dto: CreateOrderDto, manager: EntityManager) {
    if (!dto.guestCart || dto.guestCart.length === 0 || !dto.shippingAddress) {
      throw new BadRequestException('Faltan datos del invitado o el carrito está vacío.');
    }
    const productIds = dto.guestCart.map(item => item.productId);
    const products = await manager.findByIds(Product, productIds);
    const productMap = new Map(products.map(p => [p.id, p]));

    const potentialItems = dto.guestCart.map(item => ({
      product: productMap.get(item.productId),
      quantity: item.quantity,
    }));

    if (potentialItems.some(item => !item.product)) {
      throw new BadRequestException('Productos inválidos en el carrito.');
    }
    return potentialItems as { product: Product; quantity: number }[];
  }

  // --- MÉTODOS DE BÚSQUEDA (Sin cambios) ---

  async findOrdersByUser(user: User) {
    return this.ordersRepo.find({
      where: { user: { id: user.id } },
      relations: ['items', 'items.product', 'region', 'commune'],
      order: { createdAt: 'DESC' }
    });
  }

  async assertOrderAccess(
    orderId: number,
    user: { id: number; role: UserRole },
  ): Promise<void> {
    const order = await this.ordersRepo.findOne({
      where: user?.role === UserRole.ADMIN
        ? { id: orderId }
        : { id: orderId, userId: user.id },
      select: ['id'],
    });

    if (!order) {
      throw new NotFoundException('Orden no encontrada');
    }
  }

  async findOrderById(orderId: number) {
    const order = await this.ordersRepo.findOne({
      where: { id: orderId },
      relations: ['items', 'items.product', 'region', 'commune']
    });
    if (!order) throw new NotFoundException('Orden no encontrada');
    return order;
  }

  async updateOrderStatus(orderId: number, status: OrderStatus) {
    const result = await this.ordersRepo.update(orderId, { status });
    if (result.affected === 0) throw new NotFoundException('Orden no encontrada');
    return this.findOrderById(orderId);
  }

  async createPosOrder(
    dto: CreatePosOrderDto,
    cashierUser: User,
  ) {
    if (
      !cashierUser ||
      !Number.isSafeInteger(cashierUser.id) ||
      cashierUser.id <= 0
    ) {
      throw new BadRequestException(
        'Vendedor no autorizado',
      );
    }

    if (
      !Array.isArray(dto.items) ||
      dto.items.length === 0 ||
      dto.items.length > 500
    ) {
      throw new BadRequestException(
        'Carrito POS invalido',
      );
    }

    const allowedMethods: string[] = [
      PaymentMethod.EFECTIVO,
      PaymentMethod.DEBITO,
      PaymentMethod.CREDITO,
      PaymentMethod.TRANSFERENCIA,
    ];

    if (!allowedMethods.includes(dto.paymentMethod)) {
      throw new BadRequestException(
        'Metodo de pago POS invalido',
      );
    }

    if (
      typeof dto.posRequestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(dto.posRequestId)
    ) {
      throw new BadRequestException(
        'Identificador de solicitud POS invalido',
      );
    }

    const posRequestId = dto.posRequestId.toLowerCase();

    const ids = new Set<number>();

    for (const item of dto.items) {
      if (
        !item ||
        !Number.isSafeInteger(item.productId) ||
        item.productId <= 0 ||
        item.productId > 2147483647 ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity <= 0 ||
        item.quantity > 10000 ||
        ids.has(item.productId)
      ) {
        throw new BadRequestException(
          'Producto o cantidad POS invalida',
        );
      }

      if (
        item.price !== undefined &&
        (
          !Number.isSafeInteger(item.price) ||
          item.price <= 0 ||
          item.price > 99999999
        )
      ) {
        throw new BadRequestException(
          'Precio POS invalido',
        );
      }

      ids.add(item.productId);
    }

    const items = [...dto.items].sort(
      (a, b) => a.productId - b.productId,
    );

    const posRequestHash = createHash('sha256')
      .update(JSON.stringify({
        sellerId: cashierUser.id,
        paymentMethod: dto.paymentMethod,
        customerName: dto.customerName || 'Publico General',
        customerRut: dto.customerRut || null,
        customerEmail: dto.customerEmail || null,
        customerPhone: dto.customerPhone || null,
        cashReceived:
          dto.paymentMethod === PaymentMethod.EFECTIVO
            ? dto.cashReceived ?? null
            : null,
        items: items.map(item => ({
          productId: item.productId,
          quantity: item.quantity,
          price: item.price ?? null,
        })),
      }))
      .digest('hex');

    const result = await this.entityManager.transaction(
      async manager => {
        const seller = await manager.findOne(User, {
          where: { id: cashierUser.id },
          loadEagerRelations: false,
        });

        if (
          !seller ||
          !seller.isActive ||
          seller.role !== UserRole.ADMIN
        ) {
          throw new BadRequestException(
            'Vendedor no autorizado',
          );
        }

        await manager.query(
          'SELECT pg_advisory_xact_lock(731205, hashtext($1::text))',
          [posRequestId],
        );

        const existing = await manager
          .getRepository(Order)
          .createQueryBuilder('o')
          .addSelect('o.posRequestHash')
          .leftJoinAndSelect('o.items', 'item')
          .leftJoinAndSelect('item.product', 'product')
          .where('o.posRequestId = :posRequestId', {
            posRequestId,
          })
          .getOne();

        if (existing) {
          if (
            existing.sellerId !== seller.id ||
            existing.channel !== OrderChannel.POS ||
            existing.posRequestHash !== posRequestHash
          ) {
            throw new ConflictException({
              message: 'Solicitud POS en conflicto',
              code: 'POS_REQUEST_CONFLICT',
            });
          }

          return { created: false, response: this.toPosResponse(existing, seller) };
        }

        const posOrderCode = '#POS-' + randomUUID();
        const orderItems: OrderItem[] = [];

        let totalAmount = 0;

        for (const item of items) {
          const product = await manager.findOne(Product, {
            where: { id: item.productId },
            loadEagerRelations: false,
            lock: { mode: 'pessimistic_write' },
          });

          if (!product) {
            throw new BadRequestException(
              'Producto no encontrado',
            );
          }

          if (product.stock < item.quantity) {
            throw new BadRequestException(
              'Stock fisico insuficiente',
            );
          }

          const regularPrice = Number(product.price);
          const offerPrice = Number(product.offerPrice || 0);

          const unitPrice = item.price !== undefined
            ? item.price
            : (offerPrice > 0 ? offerPrice : regularPrice);

          if (
            !Number.isSafeInteger(unitPrice) ||
            unitPrice <= 0 ||
            unitPrice > 99999999
          ) {
            throw new BadRequestException(
              'Precio de producto invalido',
            );
          }

          totalAmount += unitPrice * item.quantity;

          if (
            !Number.isSafeInteger(totalAmount) ||
            totalAmount > 99999999
          ) {
            throw new BadRequestException(
              'Total de venta invalido',
            );
          }

          const previousStock = product.stock;
          const newStock = previousStock - item.quantity;
          const unitCost = Number(product.costPrice || 0);

          if (!Number.isFinite(unitCost) || unitCost < 0) {
            throw new BadRequestException(
              'Costo de producto invalido',
            );
          }

          product.stock = newStock;
          await manager.save(product);

          const orderItem = manager.create(OrderItem, {
            product,
            quantity: item.quantity,
            price: unitPrice,
          });

          orderItems.push(orderItem);

          const movement = manager.create(Kardex, {
            product,
            movementType: KardexMovementType.SALIDA_VENTA,
            quantity: item.quantity,
            previousStock,
            newStock,
            unitCost,
            totalValue: Number(
              (unitCost * item.quantity).toFixed(2),
            ),
            reference: posOrderCode,
            notes: 'Venta presencial POS',
            user: seller,
          });

          await manager.save(movement);
        }

        let cashReceived = 0;
        let changeGiven = 0;

        if (dto.paymentMethod === PaymentMethod.EFECTIVO) {
          cashReceived = dto.cashReceived ?? totalAmount;

          if (
            !Number.isSafeInteger(cashReceived) ||
            cashReceived < totalAmount ||
            cashReceived > 99999999
          ) {
            throw new BadRequestException(
              'Efectivo recibido insuficiente o invalido',
            );
          }

          changeGiven = cashReceived - totalAmount;
        }

        const order = manager.create(Order, {
          orderCode: posOrderCode,
          posRequestId,
          posRequestHash,
          items: orderItems,
          total: totalAmount,
          shippingCost: 0,
          status: OrderStatus.PAID,
          deliveryStatus: DeliveryStatus.DELIVERED,
          channel: OrderChannel.POS,
          paymentMethod: dto.paymentMethod,
          customerName: dto.customerName || 'Publico General',
          customerRut: dto.customerRut || null,
          customerEmail: dto.customerEmail || null,
          customerPhone: dto.customerPhone || null,
          cashReceived,
          changeGiven,
          sellerId: seller.id,
        });

        const saved = await manager.save(order);

        return { created: true, response: this.toPosResponse(saved, seller) };
      },
    );

    if (result.created) {
      this.stockAlertsService
        .checkAndAlert([...ids])
        .catch(() => {
          console.error('Error evaluando alertas POS');
        });
    }

    return result.response;
  }

  private toPosResponse(saved: Order, seller: User) {
    return {
      id: saved.id,
      orderCode: saved.orderCode,
      total: Number(saved.total),
      status: saved.status,
      channel: saved.channel,
      shippingCost: Number(saved.shippingCost),
      paymentMethod: saved.paymentMethod,
      deliveryStatus: saved.deliveryStatus,
      customerName: saved.customerName,
      customerRut: saved.customerRut,
      customerEmail: saved.customerEmail,
      customerPhone: saved.customerPhone,
      cashReceived: Number(saved.cashReceived),
      changeGiven: Number(saved.changeGiven),
      createdAt: saved.createdAt,
      sellerId: seller.id,
      seller: {
        id: seller.id,
        name: seller.name,
      },
      items: [...saved.items]
        .sort((a, b) => a.id - b.id)
        .map(item => ({
          id: item.id,
          quantity: item.quantity,
          price: Number(item.price),
          product: {
            id: item.product.id,
            code: item.product.code,
            name: item.product.name,
            imageUrl: item.product.imageUrl,
          },
        })),
    };
  }

  async findAll(channel?: string) {
    const where: any = {};
    if (channel && channel !== 'ALL' && channel !== 'TODOS') {
      where.channel = channel;
    }
    return this.ordersRepo.find({
      where,
      relations: ['user', 'seller', 'items', 'items.product', 'region', 'commune'],
      order: { createdAt: 'DESC' }
    });
  }

  async updateDeliveryStatus(
    orderId: number,
    status: DeliveryStatus,
  ) {
    if (!Object.values(DeliveryStatus).includes(status)) {
      throw new BadRequestException(
        'Estado de despacho invalido',
      );
    }

    const result = await this.entityManager.transaction(
      async manager => {
        const order = await manager.findOne(Order, {
          where: { id: orderId },
          loadEagerRelations: false,
          lock: { mode: 'pessimistic_write' },
        });

        if (!order) {
          throw new NotFoundException(
            'Orden no encontrada',
          );
        }

        if (order.status !== OrderStatus.PAID) {
          throw new BadRequestException(
            'Solo se permite actualizar pedidos pagados',
          );
        }

        const changed =
          order.deliveryStatus !== status;

        const fullOrder = await manager.findOne(Order, {
          where: { id: orderId },
          relations: ['user'],
          loadEagerRelations: false,
        });

        if (changed) {
          await manager.update(Order, orderId, {
            deliveryStatus: status,
          });
        }

        return {
          id: order.id,
          orderCode: order.orderCode,
          status: order.status,
          deliveryStatus: status,
          changed,
          email:
            fullOrder?.user?.email ||
            order.guestEmail,
          name:
            fullOrder?.user?.name || 'Cliente',
        };
      },
    );

    if (result.changed && result.email) {
      this.mailService.sendOrderStatusUpdateEmail(
        result.email,
        result.name,
        result.orderCode,
        status,
      ).catch(() => {});
    }

    return {
      id: result.id,
      orderCode: result.orderCode,
      status: result.status,
      deliveryStatus: result.deliveryStatus,
    };
  }

  async cancelOrder(
    orderId: number,
    reason: string,
    adminEmail: string,
  ) {
    if (
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.trim().length > 1000
    ) {
      throw new BadRequestException(
        'Motivo de cancelacion invalido',
      );
    }

    const result = await this.entityManager.transaction(
      async manager => {
        const order = await manager.findOne(Order, {
          where: { id: orderId },
          loadEagerRelations: false,
          lock: { mode: 'pessimistic_write' },
        });

        if (!order) {
          throw new NotFoundException(
            'Orden no encontrada',
          );
        }

        if (order.status === OrderStatus.CANCELLED) {
          throw new BadRequestException(
            'La orden ya esta cancelada',
          );
        }

        if (order.status === OrderStatus.PAID) {
          throw new BadRequestException(
            'La venta requiere un proceso de devolucion verificado',
          );
        }

        if (order.status !== OrderStatus.PENDING) {
          throw new BadRequestException(
            'Estado de orden no valido',
          );
        }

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
          [orderId],
        );

        if (payment.blocked) {
          throw new BadRequestException(
            'La orden tiene pagos pendientes de conciliacion',
          );
        }

        const fullOrder = await manager.findOne(Order, {
          where: { id: orderId },
          relations: ['user'],
          loadEagerRelations: false,
        });

        await manager.update(Order, orderId, {
          status: OrderStatus.CANCELLED,
          guestAccessTokenHash: null,
          guestAccessExpiresAt: null,
        });

        return {
          id: order.id,
          orderCode: order.orderCode,
          total: Number(order.total),
          status: OrderStatus.CANCELLED,
          email:
            fullOrder?.user?.email ||
            order.guestEmail,
          name:
            fullOrder?.user?.name || 'Cliente',
        };
      },
    );

    if (result.email) {
      this.mailService.sendOrderCancelledEmail(
        result.email,
        result.name,
        result.orderCode,
        result.total,
        reason.trim(),
      ).catch(() => {});
    }

    return {
      id: result.id,
      orderCode: result.orderCode,
      status: result.status,
      creditNote: null,
      message: 'Orden pendiente cancelada',
    };
  }

  async getCreditNotesByOrder(orderId: number): Promise<CreditNote[]> {
    return this.creditNoteRepo.find({
      where: { order: { id: orderId } },
      order: { createdAt: 'DESC' },
    });
  }

  async getAllCreditNotes(): Promise<CreditNote[]> {
    return this.creditNoteRepo.find({
      relations: ['order'],
      order: { createdAt: 'DESC' },
    });
  }

  async generateCreditNotePdf(creditNoteId: number): Promise<Buffer> {
    const creditNote = await this.creditNoteRepo.findOne({
      where: { id: creditNoteId },
      relations: ['order', 'order.items', 'order.items.product', 'order.user'],
    });

    if (!creditNote) {
      throw new NotFoundException(`Nota de crédito con ID ${creditNoteId} no encontrada`);
    }

    const order = creditNote.order;
    const formatCLP = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(n);
    const formatDate = (d: Date) => new Date(d).toLocaleDateString('es-CL', { year: 'numeric', month: 'long', day: 'numeric' });

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const logoPath = path.join(process.cwd(), 'uploads', 'logo Next Z.png');
      const pageWidth = doc.page.width;
      const margin = 40;
      const contentWidth = pageWidth - (margin * 2);

      // === HEADER BANNER ===
      doc.rect(0, 0, pageWidth, 90).fill('#c8102e');
      doc.rect(0, 90, pageWidth, 4).fill('#0f172a');

      if (fs.existsSync(logoPath)) {
        doc.image(logoPath, margin, 18, { height: 54 });
      } else {
        doc.fontSize(24).font('Helvetica-Bold').fillColor('#ffffff').text('NEXT Z SHOP', margin, 25);
      }

      doc.fillColor('#ffffff').font('Helvetica').fontSize(8.5).text('COMPROBANTE OFICIAL DE ANULACIÓN', margin, 73);

      // Title & Document Code Pill
      doc.font('Helvetica-Bold').fontSize(16).fillColor('#ffffff').text('NOTA DE CRÉDITO', 0, 22, { align: 'right', width: pageWidth - margin });
      
      const codeText = creditNote.noteCode || `NC-${creditNote.id}`;
      const codePillWidth = 140;
      const codePillX = pageWidth - margin - codePillWidth;
      doc.roundedRect(codePillX, 48, codePillWidth, 22, 5).fill('#0f172a');
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#fbbf24').text(codeText, codePillX, 53, { align: 'center', width: codePillWidth });

      // === SUMMARY CARD INFO ===
      const cardY = 112;
      const cardHeight = 90;
      doc.roundedRect(margin, cardY, contentWidth, cardHeight, 8).fill('#f8fafc').strokeColor('#e2e8f0').lineWidth(1).stroke();

      // Left Column
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('FECHA DE EMISIÓN', margin + 15, cardY + 12);
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(formatDate(creditNote.createdAt), margin + 15, cardY + 24);

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('PEDIDO ASOCIADO', margin + 15, cardY + 46);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#c8102e').text(order.orderCode || `#${order.id}`, margin + 15, cardY + 58);

      // Right Column
      const rightColX = margin + (contentWidth / 2) + 10;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('CLIENTE', rightColX, cardY + 12);
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(creditNote.customerEmail, rightColX, cardY + 24, { width: 220 });

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('PROCESADO POR', rightColX, cardY + 46);
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(creditNote.cancelledBy || 'Administración', rightColX, cardY + 58);

      // === REASON BOX ===
      const reasonY = cardY + cardHeight + 12;
      const reasonHeight = 44;
      doc.roundedRect(margin, reasonY, contentWidth, reasonHeight, 6).fill('#fffbeb').strokeColor('#fcd34d').lineWidth(1).stroke();
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#92400e').text('MOTIVO DE CANCELACIÓN:', margin + 12, reasonY + 8);
      doc.font('Helvetica').fontSize(9).fillColor('#78350f').text(creditNote.reason || 'Sin motivo especificado', margin + 12, reasonY + 22, { width: contentWidth - 24 });

      // === PRODUCT TABLE ===
      let tableY = reasonY + reasonHeight + 16;
      doc.rect(margin, tableY, contentWidth, 24).fill('#1e293b');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ffffff');
      doc.text('DESCRIPCIÓN DEL PRODUCTO', margin + 12, tableY + 7, { width: 230 });
      doc.text('CANT.', margin + 250, tableY + 7, { width: 45, align: 'center' });
      doc.text('PRECIO UNIT.', margin + 300, tableY + 7, { width: 90, align: 'right' });
      doc.text('SUBTOTAL', margin + 395, tableY + 7, { width: 105, align: 'right' });

      tableY += 24;

      if (order.items && order.items.length > 0) {
        let isEven = false;
        for (const item of order.items) {
          const name = item.product?.name || 'Producto';
          const rowBg = isEven ? '#ffffff' : '#f8fafc';
          isEven = !isEven;

          doc.rect(margin, tableY, contentWidth, 24).fill(rowBg);
          doc.font('Helvetica').fontSize(9).fillColor('#0f172a');
          doc.text(name, margin + 12, tableY + 7, { width: 230 });
          doc.text(String(item.quantity), margin + 250, tableY + 7, { width: 45, align: 'center' });
          doc.text(formatCLP(Number(item.price)), margin + 300, tableY + 7, { width: 90, align: 'right' });
          doc.font('Helvetica-Bold').text(formatCLP(Number(item.price) * item.quantity), margin + 395, tableY + 7, { width: 105, align: 'right' });

          tableY += 24;
          doc.moveTo(margin, tableY).lineTo(margin + contentWidth, tableY).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
        }
      }

      // === TOTALES BOX ===
      tableY += 14;
      const totalsBoxWidth = 220;
      const totalsBoxX = margin + contentWidth - totalsBoxWidth;

      if (Number(order.shippingCost) > 0) {
        doc.font('Helvetica').fontSize(9).fillColor('#64748b').text('Costo de Envío:', totalsBoxX, tableY, { width: 100, align: 'right' });
        doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(formatCLP(Number(order.shippingCost)), totalsBoxX + 105, tableY, { width: 115, align: 'right' });
        tableY += 18;
      }

      const totalCardHeight = 32;
      doc.roundedRect(totalsBoxX, tableY, totalsBoxWidth, totalCardHeight, 6).fill('#c8102e');
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text('TOTAL NOTA:', totalsBoxX + 12, tableY + 9);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff').text(formatCLP(Number(creditNote.amount)), totalsBoxX + 100, tableY + 9, { width: 110, align: 'right' });

      // === FOOTER ===
      const footerHeight = 55;
      const footerY = doc.page.height - footerHeight;
      doc.rect(0, footerY, pageWidth, footerHeight).fill('#0f172a');
      doc.rect(0, footerY, pageWidth, 3).fill('#c8102e');

      doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff').text('Next Z se pondrá en contacto contigo para coordinar la devolución de tu dinero.', 0, footerY + 14, { align: 'center', width: pageWidth });
      doc.font('Helvetica').fontSize(8).fillColor('#94a3b8').text(`contacto@nextz.cl  •  www.nextz.cl  •  © ${new Date().getFullYear()} Next Z Shop. Todos los derechos reservados.`, 0, footerY + 32, { align: 'center', width: pageWidth });

      doc.end();
    });
  }

  async generateOrderPdf(orderId: number): Promise<Buffer> {
    const order = await this.ordersRepo.findOne({
      where: { id: orderId },
      relations: ['items', 'items.product', 'user', 'region', 'commune'],
    });

    if (!order) {
      throw new NotFoundException(`Orden con ID ${orderId} no encontrada`);
    }

    const formatCLP = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(n);
    const formatDate = (d: Date) => new Date(d).toLocaleDateString('es-CL', { year: 'numeric', month: 'long', day: 'numeric' });

    return new Promise((resolve, reject) => {
      const margin = 40;
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: margin, left: margin, right: margin, bottom: 0 },
      });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const logoPath = path.join(process.cwd(), 'uploads', 'logo Next Z.png');
      const pageWidth = doc.page.width;
      const contentWidth = pageWidth - (margin * 2);
      const footerY = doc.page.height - 55;
      const contentBottom = footerY - 16;
      const drawFooter = () => {
        doc.rect(0, footerY, pageWidth, 55).fill('#0f172a');
        doc.rect(0, footerY, pageWidth, 3).fill('#c8102e');
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#ffffff').text('¡Gracias por tu compra en Next Z Shop!', 0, footerY + 14, { align: 'center', width: pageWidth });
        doc.font('Helvetica').fontSize(8).fillColor('#94a3b8').text(`contacto@nextz.cl  •  www.nextz.cl  •  © ${new Date().getFullYear()} Next Z Shop. Todos los derechos reservados.`, 0, footerY + 32, { align: 'center', width: pageWidth });
      };

      // === HEADER BANNER ===
      doc.rect(0, 0, pageWidth, 90).fill('#c8102e');
      doc.rect(0, 90, pageWidth, 4).fill('#0f172a');

      if (fs.existsSync(logoPath)) {
        doc.image(logoPath, margin, 18, { height: 54 });
      } else {
        doc.fontSize(24).font('Helvetica-Bold').fillColor('#ffffff').text('NEXT Z SHOP', margin, 25);
      }

      doc.fillColor('#ffffff').font('Helvetica').fontSize(8.5).text('COMPROBANTE OFICIAL DE COMPRA', margin, 73);

      // Title & Document Code Pill
      doc.font('Helvetica-Bold').fontSize(16).fillColor('#ffffff').text('ORDEN DE COMPRA', 0, 22, { align: 'right', width: pageWidth - margin });

      const codeText = order.orderCode || `#${order.id}`;
      const codePillWidth = 140;
      const codePillX = pageWidth - margin - codePillWidth;
      doc.roundedRect(codePillX, 48, codePillWidth, 22, 5).fill('#0f172a');
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text(codeText, codePillX, 53, { align: 'center', width: codePillWidth });

      // === SUMMARY CARD INFO ===
      const cardY = 112;
      const cardHeight = 90;
      doc.roundedRect(margin, cardY, contentWidth, cardHeight, 8).fill('#f8fafc').strokeColor('#e2e8f0').lineWidth(1).stroke();

      // Left Column
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('FECHA DE EMISIÓN', margin + 15, cardY + 12);
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(formatDate(order.createdAt), margin + 15, cardY + 24);

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('CLIENTE', margin + 15, cardY + 46);
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(order.user?.email || order.guestEmail || 'Cliente Registrado', margin + 15, cardY + 58, { width: 210 });

      // Right Column
      const rightColX = margin + (contentWidth / 2) + 10;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('ESTADO DEL PEDIDO', rightColX, cardY + 12);
      
      const statusText = (order.status || 'COMPLETADO').toUpperCase();
      doc.roundedRect(rightColX, cardY + 24, 110, 18, 4).fill('#dcfce7');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#15803d').text(statusText, rightColX, cardY + 28, { align: 'center', width: 110 });

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#64748b').text('DIRECCIÓN DE ENTREGA', rightColX, cardY + 46);
      const addressText = order.shippingAddress ? `${order.shippingAddress}, ${order.commune?.name || ''}` : 'Retiro en Tienda';
      doc.font('Helvetica').fontSize(9).fillColor('#0f172a').text(addressText, rightColX, cardY + 58, { width: 220 });

      // === PRODUCT TABLE ===
      const continuationY = margin + 28;
      const tableHeaderHeight = 24;
      let tableY = cardY + cardHeight + 16;
      const drawTableHeader = () => {
        doc.rect(margin, tableY, contentWidth, tableHeaderHeight).fill('#1e293b');
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ffffff');
        doc.text('DESCRIPCIÓN DEL PRODUCTO', margin + 12, tableY + 7, { width: 230 });
        doc.text('CANT.', margin + 250, tableY + 7, { width: 45, align: 'center' });
        doc.text('PRECIO UNIT.', margin + 300, tableY + 7, { width: 90, align: 'right' });
        doc.text('SUBTOTAL', margin + 395, tableY + 7, { width: 105, align: 'right' });
        tableY += tableHeaderHeight;
      };
      const nextPage = () => {
        drawFooter();
        doc.addPage();
        doc.font('Helvetica-Bold').fontSize(12).fillColor('#0f172a')
          .text(`ORDEN DE COMPRA ${codeText}`, margin, margin, { width: contentWidth });
        tableY = continuationY;
      };
      drawTableHeader();

      if (order.items && order.items.length > 0) {
        let isEven = false;
        for (const item of order.items) {
          const name = item.product?.name || 'Producto';
          const rowBg = isEven ? '#ffffff' : '#f8fafc';
          isEven = !isEven;

          const nameOptions = { width: 230 };
          doc.font('Helvetica').fontSize(9);
          const maxRowHeight = contentBottom - continuationY - tableHeaderHeight;
          const rowHeight = Math.min(maxRowHeight, Math.max(24, Math.ceil(doc.heightOfString(name, nameOptions)) + 14));
          if (tableY + rowHeight > contentBottom) {
            nextPage();
            drawTableHeader();
          }

          doc.rect(margin, tableY, contentWidth, rowHeight).fill(rowBg);
          doc.font('Helvetica').fontSize(9).fillColor('#0f172a');
          doc.text(name, margin + 12, tableY + 7, { ...nameOptions, height: rowHeight - 14, ellipsis: true });
          doc.text(String(item.quantity), margin + 250, tableY + 7, { width: 45, align: 'center' });
          doc.text(formatCLP(Number(item.price)), margin + 300, tableY + 7, { width: 90, align: 'right' });
          doc.font('Helvetica-Bold').text(formatCLP(Number(item.price) * item.quantity), margin + 395, tableY + 7, { width: 105, align: 'right' });

          tableY += rowHeight;
          doc.moveTo(margin, tableY).lineTo(margin + contentWidth, tableY).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
        }
      }

      // === TOTALES BOX ===
      const hasShipping = Number(order.shippingCost) > 0;
      const totalCardHeight = 32;
      const totalsHeight = 14 + 18 + (hasShipping ? 18 : 0) + totalCardHeight;
      if (tableY + totalsHeight > contentBottom) nextPage();
      tableY += 14;
      const subtotal = order.items ? order.items.reduce((acc, item) => acc + (Number(item.price) * item.quantity), 0) : Number(order.total);
      const totalsBoxWidth = 220;
      const totalsBoxX = margin + contentWidth - totalsBoxWidth;

      doc.font('Helvetica').fontSize(9).fillColor('#64748b').text('Subtotal:', totalsBoxX, tableY, { width: 100, align: 'right' });
      doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(formatCLP(subtotal), totalsBoxX + 105, tableY, { width: 115, align: 'right' });
      tableY += 18;

      if (hasShipping) {
        doc.font('Helvetica').fontSize(9).fillColor('#64748b').text('Costo de Envío:', totalsBoxX, tableY, { width: 100, align: 'right' });
        doc.font('Helvetica').fontSize(9.5).fillColor('#0f172a').text(formatCLP(Number(order.shippingCost)), totalsBoxX + 105, tableY, { width: 115, align: 'right' });
        tableY += 18;
      }

      doc.roundedRect(totalsBoxX, tableY, totalsBoxWidth, totalCardHeight, 6).fill('#c8102e');
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text('TOTAL PAGADO:', totalsBoxX + 12, tableY + 9);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff').text(formatCLP(Number(order.total)), totalsBoxX + 100, tableY + 9, { width: 110, align: 'right' });

      // === FOOTER ===
      drawFooter();
      doc.end();
    });
  }
}
