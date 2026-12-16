import { PartialType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import {
  ValidateIf,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { CreateProductDto } from './create-product.dto';

export class UpdateProductDto extends PartialType(CreateProductDto) {
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => {
    if (typeof value === 'number') {
      return value;
    }

    if (
      typeof value === 'string' &&
      /^\d+$/.test(value)
    ) {
      return Number(value);
    }

    return value;
  })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  expectedStock?: number;
}
