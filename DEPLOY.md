# Guia de Implantação em Produção — MetaWarm

Este documento descreve o procedimento completo e reproduzível para implantar a plataforma **MetaWarm** em produção em uma VPS utilizando **Coolify** (ou Docker Compose puro com proxy reverso TLS).

---

## 1. Pré-requisitos de Infraestrutura
- **VPS recomendada (100 a 1.000 números):** 4 vCPU, 8 GB RAM, 80 GB SSD NVMe, Ubuntu 22.04/24.04 LTS.
- **Docker Engine** `>= 24.x` e **Docker Compose v2** (instalados automaticamente pelo Coolify).
- **Domínio próprio** com DNS apontado (registro `A` para o IP da VPS):
  - `app.seudominio.com.br` → Serviço `web` (Nginx interno faz proxy de `/api` e `/socket.io` para `api`).
- **Certificado SSL/HTTPS:** provisionado automaticamente via Let's Encrypt no Traefik/Coolify.

---

## 2. Variáveis de Ambiente Obrigatórias
Nunca utilize valores padrão de desenvolvimento em produção. A API valida automaticamente (`validateProductionEnv`) e **recusa iniciar** se algum segredo crítico estiver ausente ou inseguro.

Gere chaves fortes em Linux/Mac/PowerShell:
```bash
openssl rand -hex 32   # Use uma saída diferente para JWT_ACCESS_SECRET, JWT_REFRESH_SECRET e ENCRYPTION_KEY
```

Configure no painel do **Coolify → Environment Variables** (baseado em `.env.example`):

| Variável | Exemplo / Observação |
|---|---|
| `NODE_ENV` | `production` |
| `ENABLE_SWAGGER` | `false` (mantenha desligado em produção) |
| `POSTGRES_USER` | `metawarm` |
| `POSTGRES_PASSWORD` | Senha forte (mín. 24 caracteres) |
| `POSTGRES_DB` | `metawarm` |
| `REDIS_PASSWORD` | Senha forte (mín. 24 caracteres) |
| `JWT_ACCESS_SECRET` | 64 caracteres hex aleatórios |
| `JWT_REFRESH_SECRET` | 64 caracteres hex aleatórios (diferente do access) |
| `ENCRYPTION_KEY` | 64 caracteres hex (32 bytes exatos para AES-256-GCM) |
| `CORS_ORIGINS` | `https://app.seudominio.com.br` (nunca `*`) |
| `WHATSAPP_DEFAULT_PROVIDER` | `META_CLOUD` (ou `BAILEYS` conforme operação) |
| `META_WHATSAPP_ACCESS_TOKEN` | Token permanente do Usuário do Sistema na Meta |
| `META_WHATSAPP_VERIFY_TOKEN` | Token secreto aleatório configurado no Webhook da Meta |
| `META_WHATSAPP_APP_SECRET` | App Secret do aplicativo Meta (obrigatório para validação HMAC-SHA256) |
| `AI_PROVIDER` | `GEMINI` ou `OPENAI` |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Chave de API do provedor de IA escolhido |
| `ASAAS_API_KEY` | Chave de produção Asaas |
| `ASAAS_BASE_URL` | `https://api.asaas.com/v3` |
| `ASAAS_WEBHOOK_TOKEN` | Token secreto configurado no Webhook do Asaas |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Credenciais SMTP transacionais |
| `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` | E-mail e senha forte do Super Admin (trocar após primeiro acesso) |

---

## 3. Implantação Passo a Passo no Coolify
1. No Coolify, clique em **+ Add Resource → Docker Compose**.
2. Conecte seu repositório Git e informe o arquivo: `docker-compose.coolify.yml`.
3. Configure o domínio `https://app.seudominio.com.br` apontando para o serviço **`web`** (porta interna `80`).
4. Cadastre todas as variáveis da Seção 2.
5. Clique em **Deploy**.
6. Aguarde todos os containers ficarem `healthy` (`postgres`, `redis`, `api`, `worker`, `web`).
7. Execute **uma única vez** no terminal do container `api` (via Coolify → Terminal):
   ```bash
   npm run db:migrate && npm run db:seed
   ```
   *(Para bancos completamente novos sem histórico prévio, `npm run db:migrate` aplica as migrations SQL em `packages/database/drizzle/` sem risco destrutivo.)*

---

## 4. Configuração dos Webhooks Externos
- **Meta WhatsApp Cloud API:**
  - URL: `https://app.seudominio.com.br/api/network/webhooks/whatsapp`
  - Verify Token: valor de `META_WHATSAPP_VERIFY_TOKEN`
  - Campo assinado: `messages`
- **Gateway Asaas:**
  - URL: `https://app.seudominio.com.br/api/billing/webhooks/asaas`
  - Header `asaas-access-token`: valor de `ASAAS_WEBHOOK_TOKEN`
  - Eventos: `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`

---

## 5. Verificação Pós-Deploy
1. `GET https://app.seudominio.com.br/api/health` → deve retornar `{"status":"ok","services":{"postgres":true,"redis":true}}`.
2. `GET https://app.seudominio.com.br/api/docs` → deve retornar `404` (Swagger desativado em produção).
3. Login do Super Admin + ativação obrigatória de **2FA (TOTP)** na conta administrativa.
4. Confirmar persistência dos volumes `metawarm_pgdata`, `metawarm_redisdata` e `metawarm_baileys_sessions`.
