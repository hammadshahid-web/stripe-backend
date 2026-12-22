import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  COVER_FILE_TYPES,
  MAX_PRODUCT_PRICE_CENTS,
  MIN_PRODUCT_PRICE_CENTS,
  PRODUCT_FILE_TYPES,
} from '../products.constants.js';

export class CreateProductDto {
  @IsString() @MinLength(3) @MaxLength(80) title!: string;
  @IsString() @MinLength(20) @MaxLength(5000) description!: string;
  @IsInt()
  @Min(MIN_PRODUCT_PRICE_CENTS)
  @Max(MAX_PRODUCT_PRICE_CENTS)
  priceInCents!: number;
}
export class UpdateProductDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(80) title?: string;
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(5000)
  description?: string;
  @IsOptional()
  @IsInt()
  @Min(MIN_PRODUCT_PRICE_CENTS)
  @Max(MAX_PRODUCT_PRICE_CENTS)
  priceInCents?: number;
}
export class UploadUrlDto {
  @IsIn(['file', 'cover']) kind!: 'file' | 'cover';
  @IsString() @MaxLength(255) fileName!: string;
  @IsString()
  @IsIn([...PRODUCT_FILE_TYPES, ...COVER_FILE_TYPES])
  contentType!: string;
  @IsInt() @Min(1) size!: number;
}
export class UploadCompleteDto {
  @IsIn(['file', 'cover']) kind!: 'file' | 'cover';
  @IsString() key!: string;
}
export class RejectProductDto {
  @IsString() @MinLength(10) @MaxLength(500) reason!: string;
}
export class UnpublishProductDto {
  @IsString() @MinLength(10) @MaxLength(500) reason!: string;
}
