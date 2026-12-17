import {
  IsUUID,
  IsString,
  IsNotEmpty,
  IsInt,
  Min,
  Max,
  MaxLength,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  ValidateNested,
  ValidateIf,
  IsIn,
  Equals,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SaleReturnItemDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  orderItemId: number;

  @IsInt()
  @Min(1)
  @Max(10000)
  quantity: number;

  @IsInt()
  @Min(0)
  @Max(10000)
  restockQuantity: number;
}

export class CreateSaleReturnDto {
  @IsUUID('4')
  requestId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;

  @IsIn([
    'EFECTIVO',
    'DEBITO',
    'CREDITO',
    'TRANSFERENCIA',
  ])
  refundMethod: string;

  @ValidateIf(
    (obj) =>
      obj.refundMethod !== 'EFECTIVO' ||
      obj.refundReference !== undefined,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  refundReference?: string;

  @Equals(true)
  refundConfirmed: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique(item => item?.orderItemId)
  @ValidateNested({ each: true })
  @Type(() => SaleReturnItemDto)
  items: SaleReturnItemDto[];
}
