# Checklist de Publicação em Produção — MetaWarm

Marque cada item antes de liberar o acesso a clientes reais:

## Segurança e Segredos
- [ ] `NODE_ENV=production` configurado em `api` e `worker`.
- [ ] `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` e `ENCRYPTION_KEY` gerados com entropia criptográfica (`openssl rand -hex 32`), sem valores padrão.
- [ ] `CORS_ORIGINS` restrito exclusivamente ao(s) domínio(s) HTTPS de produção (sem `*`).
- [ ] `ENABLE_SWAGGER=false` (Swagger fechado ao público).
- [ ] Endpoint `/api/billing/invoices/:id/sandbox-pay` bloqueado automaticamente em produção (`403 Forbidden`).
- [ ] `META_WHATSAPP_APP_SECRET` e `ASAAS_WEBHOOK_TOKEN` configurados e validados.
- [ ] Senha inicial do Super Admin alterada e **2FA (TOTP)** ativado.

## Banco de Dados e Persistência
- [ ] Banco PostgreSQL 16 em volume persistente (`metawarm_pgdata`).
- [ ] Redis 7 com `appendonly yes` e senha (`REDIS_PASSWORD`) em volume persistente (`metawarm_redisdata`).
- [ ] Sessões Baileys montadas em volume persistente (`metawarm_baileys_sessions`).
- [ ] Migrations aplicadas (`npm run db:migrate`) e seed inicial executado (`npm run db:seed`).
- [ ] Rotina de backup automatizado (`docker/backup-postgres.sh`) agendada no cron da VPS.
- [ ] Teste de restauração em ambiente isolado validado conforme `BACKUP_RESTORE.md`.

## Integrações Externas
- [ ] Credenciais de produção do **Asaas** (`https://api.asaas.com/v3`) configuradas e webhook testado.
- [ ] Credenciais da **Meta WhatsApp Cloud API** e/ou pareamento **Baileys** validados.
- [ ] Chave de IA (`GEMINI_API_KEY` ou `OPENAI_API_KEY`) configurada para respostas automáticas contextuais.
- [ ] Servidor **SMTP** configurado e testado para e-mails de cobrança, inadimplência e alertas.

## Infraestrutura e Monitoramento
- [ ] Domínio HTTPS com certificado SSL válido (Let's Encrypt / Traefik).
- [ ] Healthcheck `GET /api/health` retornando `200 OK` com `postgres: true` e `redis: true`.
- [ ] Monitoramento externo de uptime configurado (ex.: Uptime Kuma / Better Stack) monitorando `/api/health`.
- [ ] Logs dos containers configurados com rotação (`json-file` max-size/max-file no Docker daemon).
- [ ] Plano de rollback (`ROLLBACK.md`) revisado pela equipe.
