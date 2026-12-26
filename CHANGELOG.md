# Changelog — MetaWarm

## [1.1.0] - 2026-12-26 (Auditoria e Hardening de Produção)
### Segurança (P0 / P1)
- **[P0-01]** Bloqueado `/api/billing/invoices/:id/sandbox-pay` em `NODE_ENV=production` (`403 Forbidden`) e corrigida falha IDOR validando propriedade do tenant (`invoice.tenantId === user.tenantId`).
- **[P0-02]** Adicionado validador fail-fast `validateProductionEnv()` em `main.ts` e `worker.main.ts` para impedir inicialização em produção com segredos ausentes, curtos ou padrão; comparação constant-time (`crypto.timingSafeEqual`) no token de webhook Asaas.
- **[P0-03]** Implementada verificação HMAC-SHA256 (`X-Hub-Signature-256`) com `rawBody` no webhook da Meta WhatsApp Cloud API (`POST /api/network/webhooks/whatsapp`) e parser completo de mensagens recebidas.
- **[P0-04]** Restringido CORS do `RealtimeGateway` (WebSocket) para `CORS_ORIGINS` (removido wildcard `*`).
- **[P0-05]** Adicionado `GlobalExceptionFilter` para sanitizar erros internos e impedir vazamento de stack traces ou detalhes SQL.
- **[P1-01]** Adicionado rate limiting estrito (`5–10 req/min`) nos endpoints de autenticação (`/auth/login`, `/auth/register`, `/auth/password-reset/*`).
- **[P1-02]** Adicionados DTOs validados com `class-validator` em `GroupsController`, `NetworkController`, `BillingController` e `AdminController`.
- **[P1-03]** Swagger (`/api/docs`) desabilitado automaticamente em `NODE_ENV=production` (controlável via `ENABLE_SWAGGER=true`).
- **[P1-05]** Adicionado lock distribuído Redis em `PhonesService.create` para impedir extrapolação concorrente de cota de números.
- Atualizadas dependências vulneráveis (`drizzle-orm@^0.45.4`, `nodemailer@^11.4.0` e `npm audit fix`).

### Frontend, UX e Infraestrutura (P1 / P2)
- Adicionado `ErrorBoundary` React e code-splitting (`React.lazy` para `AdminDashboard` + `manualChunks` no Vite para `react`, `recharts` e `lucide-react`).
- Proteção contra cliques duplicados (`busyKey`) nas ações críticas do painel do cliente.
- Container `api` migrado para usuário não-root (`USER node`) e adicionado volume persistente `metawarm_baileys_sessions` em `docker-compose.yml` e `docker-compose.coolify.yml`.
- Adicionados headers de segurança e compressão gzip em `docker/nginx.conf`.
- Adicionada suíte de testes de segurança, RBAC, IDOR, HMAC e concorrência (`security-and-concurrency.spec.ts`).
- Documentação completa de produção: `DEPLOY.md`, `AUDITORIA_PRODUCAO.md`, `CHECKLIST_PRODUCAO.md`, `BACKUP_RESTORE.md`, `ROLLBACK.md`, `CHANGELOG.md`.

## [1.0.0] - 2026-12-22
- Implementação inicial completa das Fases 1–8 do MetaWarm SaaS (Auth/2FA, Multi-tenancy, Números, Saúde 0–100, Rede Compartilhada, Auto-Resposta IA Seção 23, Grupos, Contatos `me_*`, Baileys v7 QR Code, Meta Cloud API, Asaas Billing/Inadimplência, Analytics CSV/Excel, Painel Cliente e Painel Admin).
