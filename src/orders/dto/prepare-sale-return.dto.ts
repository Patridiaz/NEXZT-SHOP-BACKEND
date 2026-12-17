import { OmitType } from '@nestjs/mapped-types';
import {
  CreateSaleReturnDto,
} from './create-sale-return.dto';

export class PrepareSaleReturnDto extends OmitType(
  CreateSaleReturnDto,
  ['refundConfirmed', 'refundReference'] as const,
) {}
