import { SaleReturnsService } from './sale-returns.service';
// orders.module.ts
import { Module } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from './order.entity';
import { OrderItem } from './order-item.entity';
import { CreditNote } from './credit-note.entity';
import { CartModule } from 'src/cart/cart.module';
import { PaymentTransaction } from 'src/payment/PaymentTransaction.entity';
import { Region } from 'src/locations/region.entity';
import { Commune } from 'src/locations/commune.entity';

import { KardexModule } from 'src/kardex/kardex.module';
import { ProductsModule } from 'src/products/products.module';

@Module({
  imports: [TypeOrmModule.forFeature([Order, OrderItem, CreditNote, PaymentTransaction, Region, Commune]),
    CartModule,
    KardexModule,
    ProductsModule,
  ],
  providers: [OrdersService, SaleReturnsService],
  controllers: [OrdersController],
  exports: [OrdersService], // <-- IMPORTANTE: exportar el servicio
})
export class OrdersModule { }
