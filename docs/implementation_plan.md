# MetaWarm — Plano de Implementação e Critérios de Aceitação

Este documento cobre os itens **9 e 10** das diretrizes pré-desenvolvimento. Após sua aprovação (e definição dos provedores preferidos abaixo), iniciaremos imediatamente a **Fase 1**.

---

## 9. Plano de Implementação (8 Fases)

### Fase 1 — Fundação e Infraestrutura
- Inicializar repositório Git e estrutura monorepo (`apps/api`, `apps/worker`, `apps/web`, `packages/database`, `packages/shared`).
- Configurar `docker-compose.yml` (PostgreSQL 16, Redis 7, API, Worker, Web) e `docker-compose.coolify.yml`.
- Implementar schema completo no **Drizzle ORM** (todas as 24+ entidades, índices, FKs, constraints de unicidade e migrations).
- Implementar módulo de **Autenticação & Segurança**: JWT + Refresh Token rotativo, 2FA (TOTP), recuperação de senha, gerenciamento/revogação de sessões, RBAC, rate limiting, criptografia AES-256-GCM e isolamento multiempresa (`TenantGuard`).
- Configurar Swagger (`/api/docs`) e healthchecks (`/health`).
- **Verificação:** Migrations aplicadas em PostgreSQL limpo, testes unitários e e2e de Auth/2FA/isolamento multiempresa passando.

### Fase 2 — Gerenciamento de Números e Conexões
- Implementar CRUD de `phone_accounts` respeitando a cota contratada e unicidade global (com fluxo de transferência autorizada).
- Implementar camada `IWhatsAppProvider` com:
  - **Meta WhatsApp Cloud API Adapter** (oficial, pronto para credenciais reais).
  - **MetaWarm Sandbox Provider** (para testes técnicos isolados e validação end-to-end sem violar políticas).
- Implementar máquina de estados completa (conexão WhatsApp vs. participação na rede), controles individuais (`Conectar`, `Desconectar`, `Reconectar`, `Ligar/Desligar Rede`, `Configurações`, `Remover`) e gateway WebSocket (Socket.IO + Redis Adapter) para atualização em tempo real.
- Implementar **Monitor de Saúde (0–100)** com cálculo automático baseado em métricas verificáveis.
- **Verificação:** Testes de transições válidas/inválidas da máquina de estados, eventos WebSocket e cálculo do score de saúde.

### Fase 3 — Rede Compartilhada, Contatos `me_*`, Grupos e Motor de Auto-Resposta (Seção 23)
- Implementar registro de consentimentos (`participant_consents`) e elegibilidade em tempo real na rede compartilhada.
- Implementar catálogo de contatos com gerador persistente de aliases `me_<Nome>_<NNN>`.
- Implementar módulo de **Grupos** (limite máximo de 3 grupos autorizados por número, consentimento obrigatório, entrar/sair/histórico, respeitando `provider.capabilities.supportsGroups`).
- Implementar **Motor de Conversações de Teste** (cenários de saudações, comercial, Q&A, produtos, confirmações, encerramento, mídia e falhas, marcados como automação).
- Implementar **Worker de Resposta Automática Obrigatória (Seção 23)**:
  - Fila BullMQ dedicada com deduplicação por `provider_message_id`.
  - Geração contextual via IA (OpenAI/Gemini configurável via env) com fallback para biblioteca de cenários.
  - Controle anti-loop (`max_turns`, `cooldown`) e interrupção imediata ao desconectar, sair da rede ou suspender por inadimplência.
  - Bloqueio estrito para **nunca** responder mensagens privadas externas à rede de testes.
- **Verificação:** Testes automatizados comprovando 100% de resposta em mensagens elegíveis de teste, 0% em mensagens externas, zero duplicidade e zero loops infinitos.

### Fase 4 — Painel do Cliente (React + TypeScript)
- Construir interface responsiva em fundo claro, cartões brancos, bordas arredondadas e destaques em roxo (baseada no layout da Imagem 1, com toggle opcional para modo escuro).
- Implementar barra superior (status geral da rede, Ligar/Desligar rede, indicador ao vivo, notificações).
- Implementar grade de KPIs em tempo real (todos os 9 indicadores da Seção 10 + métricas da Seção 23: recebidas, respondidas, pendentes, falhas e % de resposta).
- Implementar todas as **7 abas funcionais**: `Chips`, `Grupos`, `Atividade`, `Estatísticas` (filtros Hoje/Ontem/7d/15d/30d/Personalizado + exportação CSV/Excel), `Financeiro`, `Como funciona` e `Configurações` (2FA, sessões, notificações, LGPD).
- Zero dados fictícios exibidos como produção; todos os botões 100% integrados à API real.

### Fase 5 — Sistema Financeiro e Inadimplência
- Implementar planos comerciais, cobrança recorrente por número, adesão, desconto por quantidade, cupons, trial, tolerância e pro-rata.
- Implementar `IPaymentGateway` (com adaptador pronto para Asaas/Stripe/Mercado Pago via env + modo sandbox homologável) suportando Pix, Pix Automático, Boleto e Cartão.
- Implementar recepção de webhooks com validação de assinatura e idempotência (`payment_webhooks`).
- Implementar worker automatizado de inadimplência (suspensão após tolerância apenas nos serviços MetaWarm) e reativação automática após baixa financeira.
- **Verificação:** Testes de idempotência de webhook, cálculo pro-rata/descontos, ciclo completo de suspensão e reativação.

### Fase 6 — Painel Administrativo Geral e Notificações
- Implementar central de notificações (in-app via WebSocket + e-mail SMTP) para os 11 eventos previstos.
- Implementar Painel Admin (`/admin`): dashboard executivo (MRR, receita recebida/atraso, churn, custo por número, totais de clientes e números), gestão completa de clientes (editar, suspender/reativar com motivo, trocar plano, descontos, vencimento, baixa manual), consulta de logs de auditoria, RBAC, limites operacionais e status de filas/infraestrutura.

### Fase 7 — Qualidade, Segurança, Concorrência e Carga
- Suíte de testes unitários e de integração por módulo.
- Testes de isolamento multiempresa (garantindo que Tenant A nunca acessa/altera recursos do Tenant B).
- Testes de concorrência (webhooks simultâneos, criação simultânea de números no limite da cota, auto-respostas concorrentes).
- Script de teste de carga (k6/Artillery) validando dimensionamento e latência sob carga simulada.

### Fase 8 — Produção, Documentação e Deploy Coolify
- Documentação completa (`README.md`, guia de variáveis `.env.example`, arquitetura, guia passo a passo de implantação em VPS com Coolify).
- Scripts de backup automatizado do PostgreSQL e procedimento testado de restore/recuperação de desastres.
- Build final validado via `docker compose up --build` com todos os serviços saudáveis.

---

## 10. Critérios de Aceitação

| # | Critério | Métrica / Evidência de Validação |
|---|---|---|
| **CA-01** | **Isolamento Multiempresa** | 100% dos endpoints protegidos bloqueiam acesso cruzado entre tenants (testado automaticamente). |
| **CA-02** | **Separação Conexão vs. Rede** | Número pode estar `CONNECTED` e `OUT_OF_NETWORK`; desconexão ou inadimplência retira da rede imediatamente. |
| **CA-03** | **Auto-Resposta Obrigatória (Seção 23)** | **100%** das mensagens elegíveis em sessões de teste autorizadas respondidas com contexto, sem duplicidade e sem loops infinitos; **0%** de respostas a mensagens privadas externas. |
| **CA-04** | **Contatos `me_*` e Grupos** | Todos os participantes da rede recebem identificador persistente `me_*`; grupos exigem consentimento prévio e respeitam o teto de 3 grupos por número. |
| **CA-05** | **Painel em Tempo Real sem Dados Fictícios** | Todos os KPIs e cartões refletem exclusivamente dados reais do PostgreSQL/Redis atualizados via WebSocket; nenhum botão inoperante. |
| **CA-06** | **Financeiro Idempotente e Inadimplência** | Webhooks repetidos não geram baixas duplicadas; vencimento + tolerância suspende apenas serviços MetaWarm e pagamento reativa automaticamente. |
| **CA-07** | **Segurança e LGPD** | Credenciais/tokens criptografados em repouso, 2FA funcional, revogação de sessões, trilha de auditoria e fluxo de exclusão de dados pessoais. |
| **CA-08** | **Deploy Reproduzível** | Aplicação sobe completa via `docker compose up` e possui configuração pronta para VPS + Coolify com Swagger acessível. |

---

## Decisões Recomendadas Antes de Iniciar a Fase 1

Para já deixarmos as integrações alinhadas com o que você vai utilizar em produção, confirme suas preferências (se preferir, podemos iniciar com os padrões recomendados e manter tudo configurável via `.env`):

1. **Provedor WhatsApp principal:** Meta WhatsApp Cloud API Oficial (+ Sandbox interno para testes), ou algum BSP específico?
2. **Gateway de Pagamento (Brasil — Pix, Pix Automático, Boleto, Cartão):** Asaas (recomendado para recorrência + Pix/Boleto no Brasil), Mercado Pago, ou Stripe?
3. **Provedor de IA para o Motor de Resposta Automática (Seção 23):** Google Gemini API, OpenAI API, ou ambos suportados via adaptador?
4. **Tema Padrão do Painel:** Fundo claro com cartões brancos e roxo (conforme Seção 10) como padrão + opção de alternar para tema escuro (como no protótipo da Imagem 1)?
