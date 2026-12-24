import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { OrderStatus } from '../../../generated/prisma/client.js';

export class PaginationDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}

export class AdminOrdersQueryDto extends PaginationDto {
  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  needsReview?: boolean;
  @IsOptional() @IsString() @MaxLength(80) sellerId?: string;
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
}

export class RefundOrderDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) amountInCents?: number;
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}

export class ClearReviewDto {
  @IsString() @MinLength(5) @MaxLength(500) note!: string;
}
