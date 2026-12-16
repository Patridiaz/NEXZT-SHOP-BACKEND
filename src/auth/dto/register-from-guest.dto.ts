import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsSecurePassword } from '../../common/validators/password.validator';

export class RegisterFromGuestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  paymentToken: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email: string;

  @IsSecurePassword()
  password: string;
}
