import {
  IsArray,
  IsInt,
  Min,
  Max,
  ArrayMaxSize,
  ArrayUnique,
} from 'class-validator';

export class GetProductsByIdsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(2147483647, { each: true })
  ids: number[];
}
