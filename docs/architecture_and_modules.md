# MetaWarm — Arquitetura, Módulos, Estados, Riscos e Provedores

Este documento cobre os itens **1, 3, 6, 7 e 8** das diretrizes pré-desenvolvimento do projeto **MetaWarm**.

---

## 1. Documento de Arquitetura

### 1.1 Visão Geral e Princípios
O **MetaWarm** é uma plataforma SaaS multiempresa (multi-tenant) para gerenciamento de números WhatsApp, monitoramento contínuo de conexões, testes de comunicação em rede compartilhada autorizada e cobrança recorrente por número.

Princípios arquiteturais adotados:
- **Execução contínua (24/7):** Workers BullMQ desacoplados da API HTTP mantêm sessões, monitoramento de saúde, fila de respostas automáticas e rotina financeira operando independentemente do painel estar aberto.
- **Isolamento multiempresa rigoroso:** Todas as tabelas de domínio possuem `tenant_id` indexado, contexto de tenant injetado via JWT/Guard no NestJS e validação obrigatória em todas as queries Drizzle (com suporte a Row-Level Security no PostgreSQL como camada adicional de defesa).
- **Separação de domínios (Modular Monolith preparado para microserviços):** Organização em módulos independentes no NestJS + workers dedicados, permitindo escalar horizontalmente API, WebSocket Gateway e Workers de fila de forma independente.
- **Abstração de provedores:** Comunicação com WhatsApp, Gateways de Pagamento e Modelos de IA isolados por interfaces (`Adapter Pattern`), evitando vendor lock-in e garantindo conformidade com regras oficiais.

### 1.2 Stack Tecnológica
| Camada | Tecnologia | Função |
|---|---|---|
| **Frontend** | React 19 + TypeScript + Vite + Tailwind CSS + Recharts + Socket.IO Client | Painel do Cliente, Painel Admin, Auth/2FA, tempo real |
| **Backend API** | NestJS + TypeScript + Swagger (OpenAPI 3) + Socket.IO (Redis Adapter) | REST API, WebSockets, Auth/RBAC, Webhooks |
| **ORM & Banco** | Drizzle ORM + PostgreSQL 16 | Persistência transacional, migrations versionadas, índices |
| **Cache & Estado** | Redis 7 | Cache, sessões/rate-limit, locks distribuídos, pub/sub WS |
| **Filas & Workers** | BullMQ (sobre Redis) | Motor de conversas, fila de respostas obrigatórias (Seção 23), health checks, cobrança/inadimplência, notificações |
| **Infra & Deploy** | Docker + Docker Compose (compatível com Coolify em VPS) | Empacotamento reproduzível, healthchecks, volumes, backups |

### 1.3 Arquitetura de Alto Nível

```mermaid
flowchart LR
    subgraph Client["Frontend (React + TS)"]
        UI_Client["Painel do Cliente"]
        UI_Admin["Painel Admin"]
    end

    subgraph Edge["Proxy / Coolify (TLS)"]
        Nginx["Reverse Proxy / Traefik"]
    end

    subgraph Backend["NestJS Core"]
        API["REST API + Swagger"]
        WS["WebSocket Gateway"]
        WH["Webhook Receivers (WhatsApp / Pagamentos)"]
    end

    subgraph Workers["BullMQ Workers (Escaláveis)"]
        W_Conn["Connection & Health Worker"]
        W_Net["Network & Test Session Worker"]
        W_Reply["Auto-Reply AI Worker (100% SLA)"]
        W_Bill["Billing & Delinquency Worker"]
        W_Notif["Notification Worker (In-app + Email)"]
    end

    subgraph Data["Persistência e Estado"]
        PG[(PostgreSQL 16)]
        Redis[(Redis 7)]
    end

    subgraph External["Provedores Externos"]
        WA["Provedor WhatsApp Autorizado / Sandbox"]
        PAY["Gateway de Pagamento (Pix/Boleto/Cartão)"]
        AI["Provedor de IA (LLM)"]
        SMTP["Provedor de E-mail (SMTP/API)"]
    end

    UI_Client --> Nginx
    UI_Admin --> Nginx
    Nginx --> API
    Nginx --> WS
    WA --> WH
    PAY --> WH

    API --> PG
    API --> Redis
    WS <--> Redis
    WH --> Redis
    WH --> PG

    Redis <--> Workers
    Workers --> PG
    W_Conn --> WA
    W_Net --> WA
    W_Reply --> AI
    W_Reply --> WA
    W_Bill --> PAY
    W_Notif --> SMTP
```

### 1.4 Estrutura do Monorepo
```text
MetaWarm/
├── apps/
│   ├── api/                 # NestJS (API REST, WebSocket, Webhooks, Swagger)
│   ├── worker/              # Processador dedicado BullMQ (ou modo combinado via env)
│   └── web/                 # React + TypeScript + Vite (Cliente + Admin)
├── packages/
│   ├── database/            # Schema Drizzle, migrations, seeds de produção (roles/plans)
│   └── shared/              # Tipos TS, enums de estados, DTOs, validadores Zod
├── docker/                  # Dockerfiles multi-stage (api, worker, web) e scripts de backup
├── docs/                    # Documentação técnica, ADRs e guias de deploy Coolify
├── docker-compose.yml       # Ambiente local e base de produção
└── docker-compose.coolify.yml
```

### 1.5 Estratégia de Escalabilidade (100 → 50.000 números)
| Escala | Topologia Recomendada | Mecanismos-Chave |
|---|---|---|
| **100 – 1.000 números** | 1 VPS (4 vCPU, 8 GB RAM), 1 API, 1 Worker, PG + Redis | Concorrência BullMQ controlada, índices compostos `(tenant_id, status)` |
| **5.000 – 10.000 números** | 2–3 réplicas API/WS (Redis Adapter), 2–4 réplicas Worker por fila, PG com PgBouncer | Particionamento de `messages` e `message_events` por mês, locks distribuídos Redlock por `phone_account_id` |
| **50.000 números** | Cluster gerenciado, PG primário + réplica de leitura (analytics/exportação), Redis Cluster, Workers segmentados por fila (`reply`, `health`, `billing`, `network`) | Sharding lógico de filas, rate-limiter distribuído por número/provedor, retenção/arquivamento de logs antigos |

---

## 3. Responsabilidades de Cada Módulo

| Módulo | Responsabilidades Principais |
|---|---|
| **Auth & Security** | Login, registro, JWT + Refresh Token rotativo, revogação de sessões ativas, 2FA (TOTP + backup codes), recuperação de senha, criptografia AES-256-GCM de credenciais/tokens, rate limiting, RBAC (roles/permissions). |
| **Tenants** | Cadastro completo (PF/PJ, CPF/CNPJ, responsável, plano, cota de números, situação cadastral e financeira), isolamento multiempresa, política de retenção e exclusão LGPD. |
| **Phone Accounts** | CRUD de números respeitando a cota contratada; bloqueio de duplicidade global de telefone (com fluxo autorizado de transferência); métricas por número; histórico de desconexões e erros. |
| **Connections & Providers** | Interface `IWhatsAppProvider` com implementações plugáveis (Meta Cloud API Oficial, BSPs autorizados e Sandbox Oficial de Testes); controle de conectar/desconectar/reconectar; emissão de eventos em tempo real via WebSocket. |
| **Shared Network** | Pool centralizado de números elegíveis (conectados + adimplentes + consentimento ativo + `participating_network = true`); registro imutável de consentimentos; encerramento imediato de sessões ao sair da rede ou ficar inadimplente. |
| **Contacts (`me_*`)** | Catálogo interno persistente de participantes da rede com identificador determinístico/aleatório prefixado por `me_` (ex.: `me_Carlos_001`), rastreando primeiro/último contato, contagem de interações e status na rede. |
| **Groups** | Associação de até 3 grupos autorizados por número (quando suportado pelo provedor); consentimento explícito obrigatório antes da entrada; entrar/sair/visualizar grupos e histórico de atividades. |
| **Test Conversation & Auto-Reply Engine** | Motor de simulação (saudações, comercial, Q&A, produtos, confirmações, encerramento, mídia, falhas) claramente marcado como automação; fila persistente obrigatória de resposta automática por IA (Seção 23) com deduplicação por `provider_message_id`, controle anti-loop (limite de turnos/cooldown por sessão), retries com backoff e filtro estrito para **nunca** responder mensagens externas à rede de testes. |
| **Health Monitor** | Cálculo periódico e orientado a eventos do score `0–100` (Crítica, Instável, Regular, Boa, Excelente) baseado exclusivamente em métricas verificáveis (disponibilidade, estabilidade, entrega, erros, restrições do provedor, desconexões). |
| **Billing & Delinquency** | Planos, preço por número, taxa de adesão, descontos progressivos, cupons, trial, pro-rata, faturas, integração com gateway (Pix, Pix Automático, Boleto, Cartão), webhooks idempotentes, rotina automática de suspensão por inadimplência (apenas serviços MetaWarm) e reativação automática após baixa. |
| **Analytics & Exports** | Agregações por número e período (Hoje, Ontem, 7d, 15d, 30d, personalizado), taxas de entrega/falha/resposta (Seção 23), exportação CSV e Excel (`.xlsx`). |
| **Notifications** | Central in-app (WebSocket + histórico) e envio de e-mails para todos os 11 eventos previstos, com preferências configuráveis por cliente. |
| **Admin Panel** | Visão executiva consolidada (MRR, receita recebida/atraso, churn, clientes ativos/inadimplentes/bloqueados/trial, números por status, custo operacional), gestão de clientes/planos/descontos/baixas manuais, auditoria e limites globais. |
| **Audit & Jobs** | Trilha imutável `audit_logs` para ações sensíveis (login, suspensão, transferência de número, alteração financeira, LGPD) e registro `job_executions` para observabilidade de filas. |

---

## 6. Máquina de Estados das Conexões

A arquitetura separa explicitamente **3 eixos independentes**, evitando ambiguidades:
1. **Estado da Conexão WhatsApp** (`connection_status`)
2. **Estado de Participação na Rede MetaWarm** (`network_status`)
3. **Estado Operacional/Financeiro** (`operational_status`: ativo, em manutenção, suspenso por inadimplência, restrito pelo provedor)

```mermaid
stateDiagram-v2
    [*] --> AWAITING_CONNECTION : Cadastro do número

    state "Conexão com WhatsApp" as WA {
        AWAITING_CONNECTION --> CONNECTING : Usuário clica Conectar
        CONNECTING --> CONNECTED : Handshake/Webhook OK
        CONNECTING --> CONNECTION_ERROR : Timeout / Credencial inválida
        CONNECTED --> DISCONNECTED : Usuário clica Desconectar / Queda
        CONNECTED --> PROVIDER_RESTRICTED : Webhook de restrição do provedor
        CONNECTED --> MAINTENANCE : Admin/Sistema ativa manutenção
        DISCONNECTED --> CONNECTING : Reconectar
        CONNECTION_ERROR --> CONNECTING : Reconectar
        MAINTENANCE --> CONNECTING : Fim da manutenção
        PROVIDER_RESTRICTED --> CONNECTING : Restrição removida no provedor
    }
```

```mermaid
stateDiagram-v2
    [*] --> OUT_OF_NETWORK : Padrão seguro (Opt-in obrigatório)

    state "Participação na Rede MetaWarm" as NET {
        OUT_OF_NETWORK --> PARTICIPATING : Ligar rede [Guarda: CONNECTED + Adimplente + Consentimento ativo + Sem restrição]
        PARTICIPATING --> OUT_OF_NETWORK : Desligar rede manualmente
        PARTICIPATING --> OUT_OF_NETWORK : Conexão cai (DISCONNECTED / ERROR / MAINTENANCE)
        PARTICIPATING --> SUSPENDED_DELINQUENCY : Inadimplência após tolerância (Cancela sessões ativas)
        PARTICIPATING --> PROVIDER_RESTRICTED : Restrição reportada pelo provedor
        SUSPENDED_DELINQUENCY --> OUT_OF_NETWORK : Pagamento confirmado (se antes estava fora)
        SUSPENDED_DELINQUENCY --> PARTICIPATING : Pagamento confirmado + Conexão OK + Autorização prévia restaurada
    }
```

### Mapeamento Visual de Status (Cores Padronizadas)
| Status | Cor | Significado |
|---|---|---|
| `CONNECTED` / `PARTICIPATING` | Verde (`#16A34A`) | Conectado / Ativo na rede |
| `CONNECTING` / `AWAITING_CONNECTION` | Azul/Âmbar (`#2563EB` / `#D97706`) | Em transição ou aguardando pareamento |
| `OUT_OF_NETWORK` / `DISCONNECTED` | Cinza (`#64748B`) | Desconectado ou fora da rede voluntariamente |
| `MAINTENANCE` | Roxo/Índigo (`#7C3AED`) | Em manutenção programada |
| `CONNECTION_ERROR` / `SUSPENDED_DELINQUENCY` / `PROVIDER_RESTRICTED` | Vermelho (`#DC2626`) | Requer ação (erro técnico, financeiro ou provedor) |

---

## 7. Identificação de Riscos Técnicos e Comerciais

| Categoria | Risco | Impacto | Mitigação Arquitetural |
|---|---|---|---|
| **Conformidade / Provedor** | Uso indevido para contorno de políticas do WhatsApp ou spam | Alto | Apenas provedores autorizados/sandbox; consentimento explícito auditável; identificação de automação; nenhuma técnica de evasão; bloqueio estrito de respostas a contatos externos. |
| **Motor de Auto-Resposta (Seção 23)** | Loops infinitos entre dois números automatizados | Alto | Controle de profundidade máxima por sessão (`max_turns`), cooldown mínimo, verificação de `session_status = ACTIVE`, e deduplicação idempotente por `(phone_account_id, inbound_message_id)`. |
| **Motor de Auto-Resposta** | Indisponibilidade ou latência do provedor de IA | Médio | Fila BullMQ persistente com retries exponenciais, fallback para biblioteca contextual de cenários cadastrados caso o LLM atinja timeout/erro, garantindo SLA de 100% de resposta nas mensagens elegíveis. |
| **Financeiro** | Webhooks duplicados ou fora de ordem causando baixa/cobrança dupla | Alto | Tabela `payment_webhooks` com chave única `(gateway, external_event_id)` + transação SQL serializável/idempotente na atualização de `invoices` e `payments`. |
| **Multi-tenancy** | Vazamento de dados entre clientes | Crítico | `tenant_id` obrigatório em todas as tabelas, guard global no NestJS, escopo forçado no repositório Drizzle, testes automatizados dedicados de isolamento entre tenants na Fase 7. |
| **Escalabilidade** | Gargalo em PostgreSQL/Redis ao atingir 10k–50k números | Médio | Workers independentes por fila, particionamento temporal de `messages`/`message_events`, índices compostos e testes de carga antes da produção. |
| **LGPD** | Retenção indevida de dados pessoais ou exposição de credenciais | Alto | Criptografia AES-256-GCM para tokens/chaves, mascaramento de logs, trilha de consentimentos e endpoint/rotina de anonimização e exclusão sob demanda. |

---

## 8. Matriz de Compatibilidade com Provedores WhatsApp

O MetaWarm utiliza o padrão **Provider Adapter (`IWhatsAppProvider`)**, declarando explicitamente as capacidades suportadas (`capabilities`) de cada provedor para que a UI habilite/desabilite recursos com transparência:

| Funcionalidade | Meta WhatsApp Cloud API (Oficial) | BSPs Autorizados (ex.: Twilio / 360dialog / Gupshup) | MetaWarm Sandbox Provider (Interno para Testes Técnicos) |
|---|---|---|---|
| Envio/recebimento de texto e mídia | Sim (sujeito à janela de 24h / templates) | Sim (mesmas regras da API oficial) | Sim (100% determinístico e isolado) |
| Webhooks de entrega/leitura/falha | Sim (oficial, assinado via HMAC-SHA256) | Sim | Sim (simula entrega, latência e falhas controladas) |
| Status de restrição da conta | Sim (webhooks de qualidade/conta WABA) | Sim | Sim |
| Gerenciamento de Grupos (até 3) | **Limitado/Indisponível** na Cloud API padrão (disponível apenas em programas/APIs específicas autorizadas) | Depende do BSP | Sim (habilitado para validação completa do módulo de grupos) |
| Identificação como automação | Sim (conta comercial oficial) | Sim | Sim (metadado explícito `is_automated_test: true`) |
| Limites de taxa (Rate Limits) | Tier oficial (250 → 1k → 10k → 100k/24h) | Tier oficial | Configurável em `system_settings` |

> [!IMPORTANT]
> Quando um número estiver conectado via um provedor que não oferece suporte à API de grupos (como a Meta Cloud API padrão), o MetaWarm verifica `provider.capabilities.supportsGroups === false` e informa claramente no painel que o recurso de grupos depende de compatibilidade do provedor, sem simular ações inexistentes.
