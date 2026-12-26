# MetaWarm — Plataforma SaaS de Gerenciamento, Conectividade e Testes WhatsApp

Plataforma SaaS multiempresa para gerenciamento de números WhatsApp (Meta Cloud API Oficial, Baileys v7 QR Code e Sandbox de Testes), monitoramento contínuo de conexões, testes técnicos em rede compartilhada autorizada com resposta automática por IA (Seção 23), controle financeiro recorrente com gateway Asaas e painel administrativo geral.

## Stack Tecnológica
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS + Recharts + Socket.IO Client
- **Backend:** NestJS + TypeScript + Swagger (`/api/docs`, desabilitado em produção por padrão) + Socket.IO
- **Banco de Dados & ORM:** PostgreSQL 16 + Drizzle ORM (29 tabelas, isolamento por `tenant_id`)
- **Filas & Cache:** Redis 7 + BullMQ (workers independentes e escaláveis)
- **Infraestrutura:** Docker + Docker Compose (pronto para VPS com Coolify)

## Documentação Operacional e de Produção
- [DEPLOY.md](./DEPLOY.md) — Guia completo de implantação em VPS/Coolify, variáveis, SSL e webhooks.
- [AUDITORIA_PRODUCAO.md](./AUDITORIA_PRODUCAO.md) — Relatório completo da auditoria de segurança, código, banco e testes.
- [CHECKLIST_PRODUCAO.md](./CHECKLIST_PRODUCAO.md) — Checklist obrigatório pré-publicação.
- [BACKUP_RESTORE.md](./BACKUP_RESTORE.md) — Estratégia de backup automatizado e recuperação de desastres.
- [ROLLBACK.md](./ROLLBACK.md) — Procedimento de reversão de versões.
- [CHANGELOG.md](./CHANGELOG.md) — Histórico de alterações e correções.
- [docs/architecture_and_modules.md](./docs/architecture_and_modules.md) — Arquitetura detalhada, módulos e máquina de estados.
- [docs/database_and_flows.md](./docs/database_and_flows.md) — Diagrama ER, mapa de telas e fluxo financeiro.

## Execução Local Rápida
1. Copie `.env.example` para `.env`:
   ```bash
   cp .env.example .env
   ```
2. Suba PostgreSQL e Redis:
   ```bash
   docker compose up -d postgres redis
   ```
3. Instale dependências, aplique migrations e execute o seed base:
   ```bash
   npm install --legacy-peer-deps
   npm run db:migrate
   npm run db:seed
   ```
4. Compile e inicie API + Frontend:
   ```bash
   npm run build
   npm run dev:api
   npm run dev:web
   ```
   - Painel Web: `http://localhost:5173`
   - API REST: `http://localhost:3000/api`
   - Swagger (apenas dev): `http://localhost:3000/api/docs`

## Testes Automatizados
```bash
npm test
```
Executa testes unitários, integração end-to-end, isolamento multiempresa, RBAC, IDOR, verificação HMAC-SHA256, idempotência de webhooks, auto-resposta obrigatória da Seção 23 e concorrência de cota.
