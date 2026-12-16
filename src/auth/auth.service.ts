import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { RegisterFromGuestDto } from './dto/register-from-guest.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { PaymentService } from 'src/payment/payment.service';
import { Order } from 'src/orders/order.entity';
import { IsNull, Repository, MoreThan } from 'typeorm';
import { User } from 'src/users/user.entity';
import { RegisterDto } from './dto/register.dto';
import { MailService } from 'src/mail/mail.service';
import {
  ForgotPasswordDto,
  ResetPasswordDto,
} from './dto/recovery.dto';
import { toSafeUser } from '../users/user-response';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private userRepo: Repository<User>,

    private jwtService: JwtService,
    private paymentService: PaymentService,

    @InjectRepository(Order)
    private orderRepo: Repository<Order>,

    private mailService: MailService,
  ) {}

  async validateUser(email: string, password: string) {
    const user = await this.userRepo.findOneBy({ email });

    if (!user || !user.isActive) {
      return null;
    }

    if (!(await bcrypt.compare(password, user.password))) {
      return null;
    }

    return toSafeUser(user);
  }

  async login(user: ReturnType<typeof toSafeUser>) {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      rut: user.rut,
    };

    return {
      access_token: this.jwtService.sign(payload),
      user,
    };
  }

  async registerFromGuest(dto: RegisterFromGuestDto) {
    const paymentDetails =
      await this.paymentService.getPaymentDetails(
        dto.paymentToken,
      );

    const matches =
      paymentDetails.commerceOrder?.match(/^order-(\d+)-/);

    if (!matches?.[1]) {
      throw new NotFoundException(
        'Orden no válida en el token de pago.',
      );
    }

    const orderId = parseInt(matches[1], 10);

    const order = await this.orderRepo.findOne({
      where: {
        id: orderId,
        userId: IsNull(),
      },
    });

    if (!order) {
      throw new NotFoundException(
        'No se encontró una orden de invitado válida para este pago.',
      );
    }

    const existingUser = await this.userRepo.findOneBy({
      email: dto.email,
    });

    if (existingUser) {
      throw new ConflictException(
        'Ya existe una cuenta con este correo electrónico.',
      );
    }

    const hashedPassword = await bcrypt.hash(
      dto.password,
      10,
    );

    const newUser = this.userRepo.create({
      name: dto.name,
      email: dto.email,
      password: hashedPassword,
    });

    await this.userRepo.save(newUser);

    this.mailService
      .sendWelcomeEmail(newUser.email, newUser.name)
      .catch(() => {});

    order.user = newUser;
    order.userId = newUser.id;
    order.guestEmail = null;

    await this.orderRepo.save(order);

    return {
      message:
        'Cuenta creada exitosamente. Ya puedes iniciar sesión.',
    };
  }

  async register(dto: RegisterDto) {
    const existingUser = await this.userRepo.findOneBy({
      email: dto.email,
    });

    if (existingUser) {
      throw new ConflictException(
        'El correo electrónico ya está registrado.',
      );
    }

    const hashedPassword = await bcrypt.hash(
      dto.password,
      10,
    );

    const newUser = this.userRepo.create({
      name: dto.name,
      email: dto.email,
      password: hashedPassword,
    });

    const savedUser = await this.userRepo.save(newUser);

    this.mailService
      .sendWelcomeEmail(savedUser.email, savedUser.name)
      .catch(() => {});

    return toSafeUser(savedUser);
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const response = {
      message:
        'Si existe una cuenta asociada a este correo, recibirás instrucciones para restablecer tu contraseña.',
    };

    const user = await this.userRepo.findOneBy({
      email: dto.email,
    });

    if (!user || !user.isActive) {
      return response;
    }

    const token = crypto.randomBytes(32).toString('hex');

    const tokenHash = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    const expires = new Date(
      Date.now() + 60 * 60 * 1000,
    );

    await this.userRepo.update(user.id, {
      resetPasswordToken: tokenHash,
      resetPasswordExpires: expires,
    });

    try {
      await this.mailService.sendResetPasswordEmail(
        user.email,
        user.name,
        token,
      );
    } catch {
      console.error(
        'No se pudo enviar el correo de recuperación',
      );
    }

    return response;
  }

  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = crypto
      .createHash('sha256')
      .update(dto.token)
      .digest('hex');

    const user = await this.userRepo.findOne({
      where: {
        resetPasswordToken: tokenHash,
        resetPasswordExpires: MoreThan(new Date()),
        isActive: true,
      },
    });

    if (!user) {
      throw new BadRequestException(
        'El token es inválido o ha expirado.',
      );
    }

    const hashedPassword = await bcrypt.hash(
      dto.newPassword,
      10,
    );

    const result = await this.userRepo.update(
      {
        id: user.id,
        resetPasswordToken: tokenHash,
        resetPasswordExpires: MoreThan(new Date()),
        isActive: true,
      },
      {
        password: hashedPassword,
        resetPasswordToken: null,
        resetPasswordExpires: null,
      },
    );

    if (result.affected !== 1) {
      throw new BadRequestException(
        'El token es inválido o ha expirado.',
      );
    }

    return {
      message:
        'Tu contraseña ha sido restablecida exitosamente.',
    };
  }
}
