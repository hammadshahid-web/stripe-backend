import { IsEmail, IsString, Length } from 'class-validator';

export class RedeemDownloadDto {
  @IsString()
  @Length(43, 43)
  token!: string;
}

export class ResendDownloadDto {
  @IsEmail()
  email!: string;
}
