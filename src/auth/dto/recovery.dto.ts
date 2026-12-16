import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { IsSecurePassword } from '../../common/validators/password.validator';

export class ForgotPasswordDto {
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, {
    message: 'El token de recuperación no es válido',
  })
  token: string;

  @IsSecurePassword()
  newPassword: string;
}
