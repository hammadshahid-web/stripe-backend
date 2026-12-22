import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';

export class CreateOnboardingLinkDto {
  @ApiProperty({
    minLength: 2,
    maxLength: 2,
    example: 'US',
    description:
      'Two-letter ISO 3166-1 alpha-2 country where the seller operates.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Length(2, 2)
  @Matches(/^[A-Z]{2}$/)
  country!: string;
}
