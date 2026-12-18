/* eslint-disable prettier/prettier */
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { ProductsModule } from './products/products.module';
import { CartModule } from './cart/cart.module';
import { OrdersModule } from './orders/orders.module';
import { PaymentModule } from './payment/payment.module';
import { BrandsModule } from './brands/brands.module';
import { GamesModule } from './games/games.module';
import { EditionsModule } from './editions/editions.module';
import { ScheduleModule } from '@nestjs/schedule';
import { EventsModule } from './events/events.module';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { MaintenanceGuard } from './auth/maintenance.guard';
import { DashboardModule } from './admin/dashboard/dashboard.module';
import { LocationsModule } from './locations/locations.module';
import { CarouselModule } from './carousel/carousel.module';
import { MailModule } from './mail/mail.module';
import { RaritiesModule } from './rarities/rarities.module';
import { SettingsModule } from './settings/settings.module';
import { KardexModule } from './kardex/kardex.module';
import { SubdivisionsModule } from './subdivisions/subdivisions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
       type: 'postgres',
       url: config.getOrThrow<string>('DATABASE_URL'),
       ssl: config.get<string>('DB_SSL') === 'true',
        autoLoadEntities: true,
        synchronize: false, // Ideal para desarrollo, considera migraciones para producción
	dropSchema: false,
	migrationsRun: false,
	logging: ['error', 'warn'],
      }),
    }),
    UsersModule,
    AuthModule,
    ProductsModule,
    CartModule,
    OrdersModule,
    PaymentModule,
    BrandsModule,
    GamesModule,
    EditionsModule,
    ScheduleModule.forRoot(),
    EventsModule,
    DashboardModule,
    LocationsModule,
    CarouselModule,
    MailModule,
    RaritiesModule,
    SettingsModule,
    KardexModule,
    SubdivisionsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: MaintenanceGuard,
    },
  ],
})
export class AppModule { }
