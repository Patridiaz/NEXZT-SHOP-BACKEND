import { flowConfig } from './flow-config';
import {
  Controller,
  Get,
  Query,
  Res,
} from '@nestjs/common';

import type { Response } from 'express';
import { Public } from 'src/auth/public.decorator';
import { PaymentService } from './payment.service';

@Controller('checkout')
export class CheckoutController {
  constructor(
    private readonly paymentService: PaymentService,
  ) {}

  @Public()
  @Get('success')
  async success(
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    let title = 'Pago pendiente de verificacion';

    let message =
      'Estamos verificando el estado de tu compra.';

    let color = '#b45309';

    try {
      const payment = await this.paymentService
        .getPublicPaymentStatus(token);

      if (payment.requiresReview) {
        title = 'Pago en revision';
        message =
          'Tu pago requiere una verificacion adicional. No realices otro pago.';
      } else if (payment.processed) {
        title = 'Pedido confirmado';
        message =
          'Tu pago fue recibido y tu pedido ha sido procesado.';
        color = '#15803d';
      } else if ([3, 4].includes(payment.status)) {
        title = 'Pago no completado';
        message =
          'El intento de pago fue rechazado o anulado.';
        color = '#b91c1c';
      }
    } catch {
      message =
        'No fue posible verificar tu compra. Contacta con Nextz antes de realizar otro pago.';
    }

    return this.render(
      res,
      title,
      message,
      color,
    );
  }

  @Public()
  @Get('cancel')
  cancel(@Res() res: Response) {
    return this.render(
      res,
      'Proceso de pago interrumpido',
      'Verifica el estado de tu compra antes de realizar otro pago.',
      '#b45309',
    );
  }

  private render(
    res: Response,
    title: string,
    message: string,
    color: string,
  ) {
    res.set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    });

    return res.status(200).send(`
      <!doctype html>
      <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport"
          content="width=device-width, initial-scale=1">
        <title>Nextz - Estado de compra</title>
      </head>
      <body style="
        background:#f4f4f5;
        font-family:Arial,sans-serif;
        padding:30px;
        color:#18181b;
      ">
        <main style="
          max-width:550px;
          margin:60px auto;
          padding:35px;
          border-radius:12px;
          background:white;
          text-align:center;
        ">
          <h2>NEXTZ</h2>
          <h1 style="color:${color}">
            ${title}
          </h1>
          <p style="line-height:1.6">
            ${message}
          </p>
          <a href="${flowConfig().frontend}"
            style="
              display:inline-block;
              padding:14px 24px;
              background:#18181b;
              color:white;
              border-radius:6px;
              text-decoration:none;
            ">
            Volver a Nextz
          </a>
        </main>
      </body>
      </html>
    `);
  }
}
