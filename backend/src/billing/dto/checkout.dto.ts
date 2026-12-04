import { IsInt, Min } from 'class-validator';

/** The requested VND amount; server-configured min/max/step are checked later. */
export class CheckoutDto {
  @IsInt()
  @Min(1)
  amount: number;
}
