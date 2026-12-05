import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Sku } from '../../wallet/price-book';

export class UsageHistoryQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @IsOptional()
  @IsIn(Object.values(Sku))
  sku?: Sku;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  from?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  to?: string;
}
