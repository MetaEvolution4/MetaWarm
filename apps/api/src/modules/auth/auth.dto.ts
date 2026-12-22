import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';

export class RegisterTenantDto {
  @ApiProperty({ example: 'Tech Solutions Ltda' })
  @IsString()
  @MinLength(2)
  legalName: string;

  @ApiProperty({ enum: ['CPF', 'CNPJ'], example: 'CNPJ' })
  @IsEnum(['CPF', 'CNPJ'])
  documentType: 'CPF' | 'CNPJ';

  @ApiProperty({ example: '12345678000199' })
  @IsString()
  @MinLength(11)
  documentNumber: string;

  @ApiProperty({ example: 'contato@techsolutions.com.br' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '+5511999990000' })
  @IsString()
  phone: string;

  @ApiProperty({ example: 'Carlos Mendes' })
  @IsString()
  @MinLength(2)
  responsibleName: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password: string;

  @ApiPropertyOptional({ example: 'STARTER' })
  @IsOptional()
  @IsString()
  planCode?: string;

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50000)
  contractedNumbers?: number;
}

export class LoginDto {
  @ApiProperty({ example: 'contato@techsolutions.com.br' })
  @IsEmail()
  email: string;

  @ApiProperty()
  @IsString()
  password: string;

  @ApiPropertyOptional({ description: 'Código TOTP 6 dígitos quando 2FA está ativo' })
  @IsOptional()
  @IsString()
  totpCode?: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  refreshToken: string;
}

export class VerifyTotpDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  code: string;
}

export class RequestPasswordResetDto {
  @ApiProperty({ example: 'contato@techsolutions.com.br' })
  @IsEmail()
  email: string;
}

export class ConfirmPasswordResetDto {
  @ApiProperty()
  @IsEmail()
  email: string;

  @ApiProperty()
  @IsString()
  token: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  newPassword: string;
}
