import { flowConfig } from './flow-config';
import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Req,
  Res,
  UseGuards,
  Header,
  HttpCode,
  HttpStatus,
  ParseIntPipe,
} from '@nestjs/common';

import type { Request, Response } from 'express';
import { PaymentService } from './payment.service';
import { Public } from 'src/auth/public.decorator';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';

@Controller('payments')
export class PaymentController {
  constructor(
    private readonly paymentService: PaymentService,
  ) {}

  @Public()
  @Post('create/:orderId')
  @UseGuards(OptionalJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async createPayment(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Req() req: Request,
    @Body('guestAccessToken') guestAccessToken?: string,
  ) {
    const user = req.user as
      { id: number } | undefined;

    return this.paymentService.createPayment(
      orderId,
      user?.id,
      guestAccessToken,
    );
  }

  @Public()
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  async confirmPayment(
    @Body('token') token: string,
  ) {
    return this.paymentService.confirmPayment({
      token,
    });
  }

  @Public()
  @Post('return')
  async paymentReturn(
    @Body('token') token: string,
    @Res() res: Response,
  ) {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });

    const target = new URL(flowConfig().success);

    if (
      typeof token !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,512}$/.test(token)
    ) {
      target.searchParams.set(
        'paymentError',
        'invalid',
      );

      return res.redirect(303, target.toString());
    }

    target.searchParams.set('token', token);

    return res.redirect(303, target.toString());
  }

  @Public()
  @Get('status/:token')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async getPaymentStatus(
    @Param('token') token: string,
  ) {
    return this.paymentService
      .getPublicPaymentStatus(token);
  }
}
