# MetaWarm — Plataforma SaaS de Gerenciamento, Conectividade e Testes WhatsApp

Plataforma SaaS multiempresa para gerenciamento de números WhatsApp, monitoramento contínuo de conexões, testes técnicos em rede compartilhada autorizada com resposta automática por IA (Seção 23), controle financeiro recorrente com gateway Asaas e painel administrativo geral.

## Stack Tecnológica
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS + Recharts + Socket.IO Client
- **Backend:** NestJS + TypeScript + Swagger (`/api/docs`) + Socket.IO
- **Banco de Dados & ORM:** PostgreSQL 16 + Drizzle ORM
- **Filas & Cache:** Redis 7 + BullMQ (workers escaláveis)
- **Infraestrutura:** Docker + Docker Compose (pronto para VPS com Coolify)

## Execução Local Rápida

1. Copie `.env.example` para `.env` e ajuste as chaves desejadas:
   ```bash
   cp .env.example .env
   ```
2. Suba PostgreSQL e Redis:
   ```bash
   docker compose up -d postgres redis
   ```
3. Instale dependências, aplique o schema e execute o seed inicial (roles, planos, cenários e Super Admin):
   ```bash
   npm install --legacy-peer-deps
   npm run db:push
   npm run db:seed
   ```
4. Inicie API + Frontend:
   ```bash
   npm run dev:api
   npm run dev:web
   ```
   - Painel Web: `http://localhost:5173`
   - API REST: `http://localhost:3000/api`
   - Swagger: `http://localhost:3000/api/docs`

## Testes Automatizados (Unidade, Integração, Isolamento Multiempresa e Auto-Resposta)
```bash
npm test
```

## Implantação em VPS com Coolify
1. No Coolify, crie um novo serviço do tipo **Docker Compose** apontando para o repositório Git e selecionando `docker-compose.coolify.yml`.
2. Preencha as variáveis de ambiente obrigatórias (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `CORS_ORIGINS`, credenciais Meta Cloud API, Asaas e Gemini/OpenAI).
3. Aponte seu domínio para o serviço `web` (o Nginx interno faz proxy transparente de `/api` e `/socket.io` para o serviço `api`).
4. Após o primeiro deploy, execute uma única vez no container `api`:
   ```bash
   npm run db:push && npm run db:seed
   ```
5. Para backup automatizado do PostgreSQL, agende `docker/backup-postgres.sh` via cron na VPS.
