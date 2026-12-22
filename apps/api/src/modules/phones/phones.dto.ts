import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { ProviderType } from '@metawarm/shared';

export class CreatePhoneDto {
  @ApiProperty({ example: '+5511988881201' })
  @IsString()
  @MinLength(8)
  phoneE164: string;

  @ApiProperty({ example: 'Conta 01' })
  @IsString()
  @MinLength(2)
  accountName: string;

  @ApiPropertyOptional({ enum: ProviderType, default: ProviderType.SANDBOX })
  @IsOptional()
  @IsEnum(ProviderType)
  providerType?: ProviderType;

  @ApiPropertyOptional({ description: 'Meta Cloud API Phone Number ID (quando META_CLOUD)' })
  @IsOptional()
  @IsString()
  providerPhoneNumberId?: string;

  @ApiPropertyOptional({ description: 'Token do provedor (armazenado criptografado AES-256-GCM)' })
  @IsOptional()
  @IsString()
  providerAccessToken?: string;
}

export class UpdatePhoneSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accountName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5000)
  dailyMessageLimit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoReplyEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  providerPhoneNumberId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  providerAccessToken?: string;
}

export class ToggleNetworkDto {
  @ApiProperty({ description: 'Ligar ou desligar participação na rede MetaWarm' })
  @IsBoolean()
  participate: boolean;

  @ApiPropertyOptional({ description: 'Confirmação expressa de consentimento para participação na rede' })
  @IsOptional()
  @IsBoolean()
  consentAccepted?: boolean;
}
