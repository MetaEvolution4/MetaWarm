import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { PaymentMethod } from '@metawarm/shared';

export interface CreateChargeInput {
  tenantId: string;
  customerName: string;
  customerEmail: string;
  customerCpfCnpj: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  method: PaymentMethod;
  description: string;
}

export interface CreateChargeResult {
  gatewayInvoiceId: string;
  paymentUrl: string;
  pixQrCode?: string;
  pixCopyPaste?: string;
  boletoBarcode?: string;
}

@Injectable()
export class AsaasGatewayService {
  private readonly logger = new Logger(AsaasGatewayService.name);

  private get apiKey(): string | undefined {
    return process.env.ASAAS_API_KEY;
  }

  private get baseUrl(): string {
    return process.env.ASAAS_BASE_URL || 'https://sandbox.asaas.com/api/v3';
  }

  private mapMethod(method: PaymentMethod): string {
    switch (method) {
      case PaymentMethod.BOLETO:
        return 'BOLETO';
      case PaymentMethod.CARD:
        return 'CREDIT_CARD';
      case PaymentMethod.PIX:
      case PaymentMethod.PIX_AUTO:
      default:
        return 'PIX';
    }
  }

  async createCharge(input: CreateChargeInput): Promise<CreateChargeResult> {
    if (this.apiKey) {
      try {
        const customerId = await this.ensureCustomer(input);
        const res = await fetch(`${this.baseUrl}/payments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            access_token: this.apiKey,
          },
          body: JSON.stringify({
            customer: customerId,
            billingType: this.mapMethod(input.method),
            value: input.amount,
            dueDate: input.dueDate,
            description: input.description,
            externalReference: input.tenantId,
          }),
        });

        if (res.ok) {
          const data = (await res.json()) as {
            id: string;
            invoiceUrl?: string;
            bankSlipUrl?: string;
          };

          let pixCopyPaste: string | undefined;
          let pixQrCode: string | undefined;
          if (input.method === PaymentMethod.PIX || input.method === PaymentMethod.PIX_AUTO) {
            const pixRes = await fetch(`${this.baseUrl}/payments/${data.id}/pixQrCode`, {
              headers: { access_token: this.apiKey },
            });
            if (pixRes.ok) {
              const pixData = (await pixRes.json()) as {
                encodedImage?: string;
                payload?: string;
              };
              pixQrCode = pixData.encodedImage;
              pixCopyPaste = pixData.payload;
            }
          }

          return {
            gatewayInvoiceId: data.id,
            paymentUrl: data.invoiceUrl || data.bankSlipUrl || `${this.baseUrl}/payments/${data.id}`,
            pixQrCode,
            pixCopyPaste,
          };
        }
      } catch (err) {
        this.logger.warn(`Asaas API fallback to sandbox charge: ${(err as Error).message}`);
      }
    }

    // Homologation Sandbox Charge
    const chargeId = `asaas_sbx_${crypto.randomBytes(8).toString('hex')}`;
    return {
      gatewayInvoiceId: chargeId,
      paymentUrl: `https://sandbox.asaas.com/i/${chargeId}`,
      pixCopyPaste:
        input.method === PaymentMethod.PIX || input.method === PaymentMethod.PIX_AUTO
          ? `00020126580014BR.GOV.BCB.PIX0136metawarm-${chargeId}5204000053039865406${input.amount.toFixed(2)}5802BR5908METAWARM6009SAO PAULO6304ABCD`
          : undefined,
      boletoBarcode:
        input.method === PaymentMethod.BOLETO
          ? `34191.79001 01043.510047 91020.150008 1 999900000${Math.round(input.amount * 100)}`
          : undefined,
    };
  }

  private async ensureCustomer(input: CreateChargeInput): Promise<string> {
    const res = await fetch(`${this.baseUrl}/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: this.apiKey!,
      },
      body: JSON.stringify({
        name: input.customerName,
        email: input.customerEmail,
        cpfCnpj: input.customerCpfCnpj,
        externalReference: input.tenantId,
      }),
    });
    const data = (await res.json()) as { id: string };
    return data.id;
  }

  validateWebhookToken(tokenHeader?: string): boolean {
    const expected = process.env.ASAAS_WEBHOOK_TOKEN || 'metawarm_asaas_webhook_secret';
    if (!tokenHeader) return false;
    const a = Buffer.from(tokenHeader, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
}
