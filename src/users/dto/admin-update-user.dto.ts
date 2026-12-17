import {
  IsString,
  IsEmail,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { UserRole } from '../user.entity';
import { IsSecurePassword } from '../../common/validators/password.validator';

export class AdminUpdateUserDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsSecurePassword()
  password?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(UserRole)
  role?: UserRole;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(20)
  rut?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(250)
  address?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  city?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  commune?: string;
}
