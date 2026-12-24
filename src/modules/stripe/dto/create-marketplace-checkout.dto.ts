import { IsString, Length } from 'class-validator';

export class CreateMarketplaceCheckoutDto {
  @IsString()
  @Length(1, 64)
  productId!: string;
}
