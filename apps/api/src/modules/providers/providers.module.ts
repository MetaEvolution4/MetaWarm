import { Global, Module } from '@nestjs/common';
import {
  MetaCloudWhatsAppProvider,
  SandboxWhatsAppProvider,
  WhatsAppProviderRegistry,
} from './whatsapp-providers.service';
import { BaileysWhatsAppProvider } from './baileys-provider.service';

@Global()
@Module({
  providers: [
    SandboxWhatsAppProvider,
    MetaCloudWhatsAppProvider,
    BaileysWhatsAppProvider,
    WhatsAppProviderRegistry,
  ],
  exports: [
    WhatsAppProviderRegistry,
    SandboxWhatsAppProvider,
    MetaCloudWhatsAppProvider,
    BaileysWhatsAppProvider,
  ],
})
export class ProvidersModule {}
