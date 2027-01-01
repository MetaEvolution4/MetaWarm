import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as QRCode from 'qrcode';
import pino from 'pino';
import {
  phoneAccounts,
  networkParticipants,
  connectionSessions,
  eq,
  and,
} from '@metawarm/database';
import { ConnectionStatus, NetworkStatus, ProviderType } from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  IWhatsAppProvider,
  ProviderCapabilities,
  ProviderConnectionResult,
  ProviderSendMessageInput,
  ProviderSendMessageResult,
} from './whatsapp-provider.interface';

// Native ESM dynamic import helper (prevents TypeScript CJS downleveling to require())
const loadBaileys = (): Promise<any> =>
  new Function('return import("@whiskeysockets/baileys")')() as Promise<any>;

interface BaileysSessionEntry {
  phoneAccountId: string;
  tenantId: string;
  phoneE164: string;
  lidDigits: string | null;
  socket: any | null;
  qrCodeDataUrl: string | null;
  connected: boolean;
  manualDisconnect: boolean;
}

@Injectable()
export class BaileysWhatsAppProvider implements IWhatsAppProvider, OnModuleInit, OnModuleDestroy {
  readonly type = ProviderType.BAILEYS;
  readonly capabilities: ProviderCapabilities = {
    supportsGroups: true,
    supportsMedia: true,
    supportsDeliveryWebhooks: true,
    requiresTemplateOutside24h: false,
    isSandbox: false,
  };

  private readonly logger = new Logger(BaileysWhatsAppProvider.name);
  private readonly sessions = new Map<string, BaileysSessionEntry>();
  private readonly savedContactsOnDevice = new Set<string>();
  private readonly sessionsRoot = path.resolve(process.cwd(), 'baileys_sessions');
  private inboundHandler:
    | ((payload: {
        recipientPhoneId: string;
        senderPhoneE164: string;
        providerMessageId: string;
        body: string;
      }) => Promise<void>)
    | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly realtime: RealtimeGateway,
  ) {
    if (!fs.existsSync(this.sessionsRoot)) {
      fs.mkdirSync(this.sessionsRoot, { recursive: true });
    }
  }

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const savedBaileys = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(
          and(
            eq(phoneAccounts.providerType, ProviderType.BAILEYS),
            eq(phoneAccounts.connectionStatus, ConnectionStatus.CONNECTED),
          ),
        );

      for (const phone of savedBaileys) {
        const authDir = path.join(this.sessionsRoot, phone.id);
        if (fs.existsSync(path.join(authDir, 'creds.json'))) {
          this.logger.log(`Auto-restoring Baileys session for ${phone.accountName} (${phone.phoneE164})`);
          this.connect(phone.phoneE164, undefined, {
            phoneAccountId: phone.id,
            tenantId: phone.tenantId,
          }).catch((err) =>
            this.logger.warn(`Auto-restore failed for ${phone.id}: ${(err as Error).message}`),
          );
        }
      }
    } catch (err) {
      this.logger.warn(`Baileys startup restore skipped: ${(err as Error).message}`);
    }
  }

  registerInboundHandler(
    handler: (payload: {
      recipientPhoneId: string;
      senderPhoneE164: string;
      providerMessageId: string;
      body: string;
    }) => Promise<void>,
  ) {
    this.inboundHandler = handler;
  }

  getQrState(phoneAccountId: string) {
    const entry = this.sessions.get(phoneAccountId);
    return {
      connected: entry?.connected ?? false,
      qrCodeDataUrl: entry?.qrCodeDataUrl ?? null,
    };
  }

  async connect(
    phoneE164: string,
    _credentials?: Record<string, string>,
    context?: { phoneAccountId: string; tenantId: string },
  ): Promise<ProviderConnectionResult> {
    if (!context?.phoneAccountId || !context?.tenantId) {
      return { connected: false, error: 'Contexto do número ausente para iniciar sessão Baileys.' };
    }

    const { phoneAccountId, tenantId } = context;
    const existing = this.sessions.get(phoneAccountId);
    if (existing?.connected && existing.socket) {
      return { connected: true, sessionToken: `baileys_active_${phoneAccountId}` };
    }

    if (existing?.socket) {
      try {
        existing.manualDisconnect = true;
        existing.socket.end(undefined);
      } catch {
        // ignore
      }
    }

    const authDir = path.join(this.sessionsRoot, phoneAccountId);
    if (!fs.existsSync(authDir)) {
      fs.mkdirSync(authDir, { recursive: true });
    }

    const entry: BaileysSessionEntry = {
      phoneAccountId,
      tenantId,
      phoneE164,
      lidDigits: null,
      socket: null,
      qrCodeDataUrl: null,
      connected: false,
      manualDisconnect: false,
    };
    this.sessions.set(phoneAccountId, entry);

    try {
      return await this.startSocket(entry, authDir);
    } catch (err) {
      this.logger.error(`Baileys connect error (${phoneAccountId}): ${(err as Error).message}`);
      return {
        connected: false,
        error: `Falha ao iniciar sessão Baileys: ${(err as Error).message}`,
      };
    }
  }

  private async startSocket(
    entry: BaileysSessionEntry,
    authDir: string,
  ): Promise<ProviderConnectionResult> {
    const baileys = await loadBaileys();
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState, Browsers } = baileys;

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      // fallback to bundled version
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }) as any,
      browser: Browsers?.ubuntu ? Browsers.ubuntu('Chrome') : ['MetaWarm', 'Chrome', '1.0.0'],
      syncFullHistory: false,
    });

    entry.socket = sock;
    sock.ev.on('creds.update', saveCreds);

    return new Promise<ProviderConnectionResult>((resolve) => {
      let settled = false;
      const settleOnce = (res: ProviderConnectionResult) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(res);
        }
      };

      const timeout = setTimeout(() => {
        settleOnce({
          connected: false,
          awaitingQrScan: true,
          qrCodeDataUrl: entry.qrCodeDataUrl ?? undefined,
        });
      }, 12000);

      sock.ev.on('connection.update', async (update: any) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
            entry.qrCodeDataUrl = qrDataUrl;
            entry.connected = false;
            this.realtime.emitToTenant(entry.tenantId, 'phone:qr', {
              phoneAccountId: entry.phoneAccountId,
              qrCodeDataUrl: qrDataUrl,
            });
            settleOnce({
              connected: false,
              awaitingQrScan: true,
              qrCodeDataUrl: qrDataUrl,
            });
          } catch (err) {
            this.logger.warn(`QR generation failed: ${(err as Error).message}`);
          }
        }

        if (connection === 'open') {
          entry.connected = true;
          entry.qrCodeDataUrl = null;
          const rawLid: string | undefined = sock.user?.lid;
          entry.lidDigits = rawLid ? rawLid.split('@')[0].split(':')[0].replace(/\D/g, '') : null;
          const rawMeId: string | undefined = sock.user?.id;
          const realDigits = rawMeId ? rawMeId.split('@')[0].split(':')[0].replace(/\D/g, '') : null;
          if (realDigits) {
            entry.phoneE164 = `+${realDigits}`;
          }
          const now = new Date();
          this.logger.log(
            `Baileys v7 connected for phoneAccountId=${entry.phoneAccountId} (realPhone=${entry.phoneE164}, lid=${entry.lidDigits ?? 'none'})`,
          );

          await this.database.db
            .update(phoneAccounts)
            .set({
              connectionStatus: ConnectionStatus.CONNECTED,
              lastConnectedAt: now,
              lastErrorMessage: null,
              updatedAt: now,
            })
            .where(eq(phoneAccounts.id, entry.phoneAccountId));

          await this.database.db.insert(connectionSessions).values({
            tenantId: entry.tenantId,
            phoneAccountId: entry.phoneAccountId,
            status: ConnectionStatus.CONNECTED,
            connectedAt: now,
          });

          this.realtime.emitToTenant(entry.tenantId, 'phone:qr', {
            phoneAccountId: entry.phoneAccountId,
            qrCodeDataUrl: null,
            connected: true,
          });
          this.realtime.emitToTenant(entry.tenantId, 'phone:updated', {
            phoneAccountId: entry.phoneAccountId,
          });

          settleOnce({
            connected: true,
            sessionToken: `baileys_open_${entry.phoneAccountId}_${Date.now()}`,
          });
        }

        if (connection === 'close') {
          entry.connected = false;
          const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;

          if (isLoggedOut) {
            try {
              fs.rmSync(authDir, { recursive: true, force: true });
            } catch {
              // ignore
            }
          }

          if (!entry.manualDisconnect && !isLoggedOut) {
            this.logger.log(`Baileys reconnecting for ${entry.phoneAccountId} (code=${statusCode})`);
            setTimeout(() => {
              if (!entry.manualDisconnect) {
                this.startSocket(entry, authDir).catch(() => undefined);
              }
            }, 3000);
          } else {
            const now = new Date();
            await this.database.db
              .update(phoneAccounts)
              .set({
                connectionStatus: ConnectionStatus.DISCONNECTED,
                networkStatus: NetworkStatus.OUT_OF_NETWORK,
                lastDisconnectedAt: now,
                updatedAt: now,
              })
              .where(eq(phoneAccounts.id, entry.phoneAccountId));

            await this.database.db
              .update(networkParticipants)
              .set({ isActiveInNetwork: false, isEligible: false, leftAt: now })
              .where(eq(networkParticipants.phoneAccountId, entry.phoneAccountId));

            this.realtime.emitToTenant(entry.tenantId, 'phone:updated', {
              phoneAccountId: entry.phoneAccountId,
            });
          }

          settleOnce({
            connected: false,
            error: isLoggedOut
              ? 'Sessão WhatsApp desconectada no celular. Escaneie o QR Code novamente.'
              : `Conexão encerrada (código ${statusCode ?? 'desconhecido'}).`,
          });
        }
      });

      sock.ev.on('messages.upsert', async (event: any) => {
        if (event.type !== 'notify' || !this.inboundHandler) return;
        for (const msg of event.messages) {
          if (msg.key.fromMe) continue;
          const rawJid = msg.key.remoteJid || '';
          const altJid = msg.key.remoteJidAlt || '';
          if (!rawJid || rawJid.endsWith('@g.us') || rawJid === 'status@broadcast') continue;

          // Unwrap ephemeral / viewOnce containers if present
          const innerMsg =
            msg.message?.ephemeralMessage?.message ||
            msg.message?.viewOnceMessage?.message ||
            msg.message?.viewOnceMessageV2?.message ||
            msg.message;

          const body =
            innerMsg?.conversation ||
            innerMsg?.extendedTextMessage?.text ||
            innerMsg?.imageMessage?.caption ||
            '';
          if (!body) continue;

          // Resolve sender E.164: handle both @s.whatsapp.net and @lid (using our known session LIDs)
          let senderE164 = '';
          if (rawJid.endsWith('@s.whatsapp.net')) {
            const d = rawJid.split('@')[0].split(':')[0].replace(/\D/g, '');
            if (d) senderE164 = `+${d}`;
          } else if (altJid.endsWith('@s.whatsapp.net')) {
            const d = altJid.split('@')[0].split(':')[0].replace(/\D/g, '');
            if (d) senderE164 = `+${d}`;
          } else if (rawJid.endsWith('@lid')) {
            const lidDigits = rawJid.split('@')[0].split(':')[0].replace(/\D/g, '');
            // 1. Check our active Baileys sessions by known LID
            for (const s of this.sessions.values()) {
              if (s.lidDigits && s.lidDigits === lidDigits) {
                senderE164 = s.phoneE164;
                break;
              }
            }
            // 2. Fallback to Baileys v7 lidMapping if available
            if (!senderE164 && sock.signalRepository?.lidMapping?.getPNForLID) {
              try {
                const pn = await sock.signalRepository.lidMapping.getPNForLID(rawJid);
                if (pn) {
                  const d = String(pn).split('@')[0].split(':')[0].replace(/\D/g, '');
                  if (d) senderE164 = `+${d}`;
                }
              } catch {
                // ignore
              }
            }
            if (!senderE164 && lidDigits) {
              senderE164 = `+${lidDigits}`;
            }
          }

          if (!senderE164) continue;

          try {
            await this.inboundHandler({
              recipientPhoneId: entry.phoneAccountId,
              senderPhoneE164: senderE164,
              providerMessageId: msg.key.id || `byl_${Date.now()}`,
              body,
            });
          } catch (err) {
            this.logger.warn(`Inbound Baileys message error: ${(err as Error).message}`);
          }
        }
      });
    });
  }

  async disconnect(_phoneE164: string, context?: { phoneAccountId: string }): Promise<void> {
    if (!context?.phoneAccountId) return;
    const entry = this.sessions.get(context.phoneAccountId);
    if (!entry) return;
    entry.manualDisconnect = true;
    entry.connected = false;
    entry.qrCodeDataUrl = null;
    try {
      entry.socket?.end(undefined);
    } catch {
      // ignore
    }
    this.sessions.delete(context.phoneAccountId);
  }

  async sendMessage(input: ProviderSendMessageInput): Promise<ProviderSendMessageResult> {
    if (!input.phoneAccountId) {
      return { success: false, error: 'phoneAccountId ausente para envio via Baileys.' };
    }
    const entry = this.sessions.get(input.phoneAccountId);
    if (!entry?.socket || !entry.connected) {
      return {
        success: false,
        error: 'Sessão Baileys não está conectada. Escaneie o QR Code na aba Chips.',
      };
    }

    let toDigits = input.toPhoneE164.replace(/\D/g, '');
    // Auto-prepend Brazil country code 55 if user registered 10/11-digit DDD+phone without 55
    if (toDigits.length === 10 || toDigits.length === 11) {
      toDigits = `55${toDigits}`;
    }
    const candidates = [toDigits];
    if (toDigits.startsWith('55') && toDigits.length === 13 && toDigits[4] === '9') {
      candidates.push(toDigits.slice(0, 4) + toDigits.slice(5));
    } else if (toDigits.startsWith('55') && toDigits.length === 12) {
      candidates.push(toDigits.slice(0, 4) + '9' + toDigits.slice(4));
    }

    let targetJid = `${toDigits}@s.whatsapp.net`;
    try {
      for (const candidate of candidates) {
        const results = await entry.socket.onWhatsApp(candidate);
        if (results && results.length > 0 && results[0].exists && results[0].jid) {
          targetJid = results[0].jid;
          break;
        }
      }
    } catch (err) {
      this.logger.warn(`onWhatsApp lookup fallback for ${toDigits}: ${(err as Error).message}`);
    }

    try {
      let content: any = { text: input.body };
      if (input.contentType === 'IMAGE') {
        if (input.mediaBuffer) {
          content = { image: input.mediaBuffer, caption: input.body, mimetype: 'image/png' };
        } else if (input.mediaUrl) {
          content = { image: { url: input.mediaUrl }, caption: input.body };
        }
      }
      const sent = await entry.socket.sendMessage(targetJid, content);
      return {
        success: true,
        providerMessageId: sent?.key?.id || `byl_sent_${Date.now()}`,
      };
    } catch (err) {
      this.logger.error(`Baileys sendMessage failed (${targetJid}):`, err);
      return {
        success: false,
        error: `Falha ao enviar via Baileys (${targetJid}): ${(err as Error).message}`,
      };
    }
  }

  /**
   * Registers an unknown sender contact on the receiving WhatsApp device (addressbook app-state)
   * when supported by Baileys v7.
   */
  async ensureContactSaved(
    phoneAccountId: string,
    contactPhoneE164: string,
    displayName: string,
  ): Promise<boolean> {
    const entry = this.sessions.get(phoneAccountId);
    if (!entry?.socket || !entry.connected) return false;
    if (typeof entry.socket.addOrEditContact !== 'function') return false;

    const digits = contactPhoneE164.replace(/\D/g, '');
    if (!digits) return false;
    const cacheKey = `${phoneAccountId}:${digits}`;
    if (this.savedContactsOnDevice.has(cacheKey)) return true;
    const jid = `${digits}@s.whatsapp.net`;

    try {
      await entry.socket.addOrEditContact(jid, {
        fullName: displayName,
        firstName: displayName,
        saveOnPrimaryAddressbook: true,
      });
      this.savedContactsOnDevice.add(cacheKey);
      this.logger.log(`Contact ${displayName} (${contactPhoneE164}) registered on phone ${phoneAccountId}`);
      return true;
    } catch (err) {
      this.logger.debug(`addOrEditContact skipped for ${contactPhoneE164}: ${(err as Error).message}`);
      return false;
    }
  }

  async onModuleDestroy() {
    for (const entry of this.sessions.values()) {
      entry.manualDisconnect = true;
      try {
        entry.socket?.end(undefined);
      } catch {
        // ignore
      }
    }
    this.sessions.clear();
  }
}
