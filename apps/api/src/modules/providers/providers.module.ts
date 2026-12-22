import { Global, Module } from '@nestjs/common';
import {
  MetaCloudWhatsAppProvider,
  SandboxWhatsAppProvider,
  WhatsAppProviderRegistry,
} from './whatsapp-providers.service';

@Global()
@Module({
  providers: [SandboxWhatsAppProvider, MetaCloudWhatsAppProvider, WhatsAppProviderRegistry],
  exports: [WhatsAppProviderRegistry, SandboxWhatsAppProvider, MetaCloudWhatsAppProvider],
})
export class ProvidersModule {}
