import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { ProviderType } from '@metawarm/shared';
import {
  IWhatsAppProvider,
  ProviderCapabilities,
  ProviderConnectionResult,
  ProviderSendMessageInput,
  ProviderSendMessageResult,
} from './whatsapp-provider.interface';
import { BaileysWhatsAppProvider } from './baileys-provider.service';

@Injectable()
export class SandboxWhatsAppProvider implements IWhatsAppProvider {
  readonly type = ProviderType.SANDBOX;
  readonly capabilities: ProviderCapabilities = {
    supportsGroups: true,
    supportsMedia: true,
    supportsDeliveryWebhooks: true,
    requiresTemplateOutside24h: false,
    isSandbox: true,
  };

  async connect(phoneE164: string): Promise<ProviderConnectionResult> {
    if (!phoneE164 || phoneE164.length < 8) {
      return { connected: false, error: 'Número de telefone inválido para conexão Sandbox' };
    }
    return {
      connected: true,
      sessionToken: `sandbox_sess_${crypto.randomBytes(16).toString('hex')}`,
    };
  }

  async disconnect(_phoneE164: string): Promise<void> {
    return;
  }

  async sendMessage(input: ProviderSendMessageInput): Promise<ProviderSendMessageResult> {
    if (input.body.includes('__SIMULATE_FAILURE__')) {
      return {
        success: false,
        error: 'Falha controlada de comunicação no ambiente Sandbox',
      };
    }
    return {
      success: true,
      providerMessageId: `sbx_wamid_${crypto.randomBytes(12).toString('hex')}`,
    };
  }
}

@Injectable()
export class MetaCloudWhatsAppProvider implements IWhatsAppProvider {
  readonly type = ProviderType.META_CLOUD;
  readonly capabilities: ProviderCapabilities = {
    supportsGroups: false, // Meta Cloud API padrão não disponibiliza criação/entrada em grupos
    supportsMedia: true,
    supportsDeliveryWebhooks: true,
    requiresTemplateOutside24h: true,
    isSandbox: false,
  };

  private get apiVersion(): string {
    return process.env.META_WHATSAPP_API_VERSION || 'v21.0';
  }

  async connect(
    _phoneE164: string,
    credentials?: Record<string, string>,
  ): Promise<ProviderConnectionResult> {
    const token = credentials?.accessToken || process.env.META_WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = credentials?.phoneNumberId;

    if (!token || !phoneNumberId) {
      return {
        connected: false,
        error:
          'Credenciais da Meta Cloud API (phoneNumberId e accessToken) não configuradas para este número.',
      };
    }

    try {
      const url = `https://graph.facebook.com/${this.apiVersion}/${phoneNumberId}?fields=verified_name,quality_rating,status`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errBody = await res.text();
        return {
          connected: false,
          error: `Meta Cloud API rejeitou a verificação (${res.status}): ${errBody.slice(0, 200)}`,
        };
      }
      const data = (await res.json()) as { status?: string; quality_rating?: string };
      if (data.status === 'FLAGGED' || data.status === 'RESTRICTED') {
        return {
          connected: false,
          restricted: true,
          error: `Conta sinalizada/restrita pela Meta (${data.status})`,
        };
      }
      return {
        connected: true,
        sessionToken: `meta_verified_${phoneNumberId}_${Date.now()}`,
      };
    } catch (err) {
      return {
        connected: false,
        error: `Erro de rede ao conectar à Meta Cloud API: ${(err as Error).message}`,
      };
    }
  }

  async disconnect(_phoneE164: string): Promise<void> {
    // Cloud API is stateless webhook-based; local disconnect stops platform routing.
    return;
  }

  async sendMessage(input: ProviderSendMessageInput): Promise<ProviderSendMessageResult> {
    const token = input.accessToken || process.env.META_WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = input.phoneNumberId;

    if (!token || !phoneNumberId) {
      return {
        success: false,
        error: 'Credenciais Meta Cloud API ausentes para envio.',
      };
    }

    const toDigits = input.toPhoneE164.replace(/\D/g, '');
    const payload: Record<string, unknown> = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toDigits,
      type: 'text',
      text: { body: input.body },
    };

    try {
      const url = `https://graph.facebook.com/${this.apiVersion}/${phoneNumberId}/messages`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        messages?: Array<{ id: string }>;
        error?: { message?: string; code?: number };
      };

      if (!res.ok || !data.messages?.[0]?.id) {
        const isRestricted = data.error?.code === 131031 || data.error?.code === 368;
        return {
          success: false,
          restricted: isRestricted,
          error: data.error?.message || `Erro HTTP ${res.status} na Meta Cloud API`,
        };
      }

      return {
        success: true,
        providerMessageId: data.messages[0].id,
      };
    } catch (err) {
      return {
        success: false,
        error: `Falha de rede ao enviar via Meta Cloud API: ${(err as Error).message}`,
      };
    }
  }
}

@Injectable()
export class WhatsAppProviderRegistry {
  constructor(
    private readonly sandbox: SandboxWhatsAppProvider,
    private readonly metaCloud: MetaCloudWhatsAppProvider,
    private readonly baileys: BaileysWhatsAppProvider,
  ) {}

  get(type: string): IWhatsAppProvider {
    if (type === ProviderType.META_CLOUD) {
      return this.metaCloud;
    }
    if (type === ProviderType.BAILEYS) {
      return this.baileys;
    }
    return this.sandbox;
  }
}
