import { ProviderType } from '@metawarm/shared';

export interface ProviderCapabilities {
  supportsGroups: boolean;
  supportsMedia: boolean;
  supportsDeliveryWebhooks: boolean;
  requiresTemplateOutside24h: boolean;
  isSandbox: boolean;
}

export interface ProviderConnectionResult {
  connected: boolean;
  awaitingQrScan?: boolean;
  qrCodeDataUrl?: string;
  sessionToken?: string;
  error?: string;
  restricted?: boolean;
}

export interface ProviderSendMessageInput {
  phoneAccountId?: string;
  fromPhoneE164: string;
  toPhoneE164: string;
  phoneNumberId?: string | null;
  accessToken?: string | null;
  contentType: 'TEXT' | 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  body: string;
  mediaUrl?: string | null;
  mediaBuffer?: Buffer | null;
  isAutomatedTest: boolean;
}

export interface ProviderSendMessageResult {
  success: boolean;
  providerMessageId?: string;
  error?: string;
  restricted?: boolean;
}

export interface IWhatsAppProvider {
  readonly type: ProviderType;
  readonly capabilities: ProviderCapabilities;
  connect(
    phoneE164: string,
    credentials?: Record<string, string>,
    context?: { phoneAccountId: string; tenantId: string },
  ): Promise<ProviderConnectionResult>;
  disconnect(phoneE164: string, context?: { phoneAccountId: string }): Promise<void>;
  sendMessage(input: ProviderSendMessageInput): Promise<ProviderSendMessageResult>;
}
