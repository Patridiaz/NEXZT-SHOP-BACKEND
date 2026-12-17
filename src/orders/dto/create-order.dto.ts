import { IsUUID } from 'class-validator';
import {
  IsEmail,
  IsNotEmpty,
  IsArray,
  ValidateNested,
  IsOptional,
  IsString,
  IsNumber,
  IsInt,
  Min,
  Max,
  MaxLength,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  ValidateIf,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';
import { IsSecurePassword } from '../../common/validators/password.validator';

class GuestCartItemDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  productId: number;

  @IsInt()
  @Min(1)
  @Max(10000)
  quantity: number;
}

export class CreateOrderDto {
  @ValidateIf((obj) =>
    obj.password !== undefined ||
    obj.guestEmail !== undefined
  )
  @IsEmail()
  @MaxLength(254)
  guestEmail?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  shippingAddress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  regionName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  communeName?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsSecurePassword()
  password?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  fullName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  rut?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique(
    (item) => item?.productId,
    { message: 'No se permiten productos duplicados' },
  )
  @ValidateNested({ each: true })
  @Type(() => GuestCartItemDto)
  guestCart?: GuestCartItemDto[];
}

export class PosItemDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  productId: number;

  @IsInt()
  @Min(1)
  @Max(10000)
  quantity: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(99999999)
  price?: number;
}

export class CreatePosOrderDto {

  @IsUUID('4')
  posRequestId: string;


  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique(
    (item) => item?.productId,
    { message: 'No se permiten productos duplicados' },
  )
  @ValidateNested({ each: true })
  @Type(() => PosItemDto)
  items: PosItemDto[];

  @IsIn([
    'EFECTIVO',
    'DEBITO',
    'CREDITO',
    'TRANSFERENCIA',
  ])
  paymentMethod: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  customerRut?: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  customerEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  customerPhone?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(99999999)
  cashReceived?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  changeGiven?: number;
}
