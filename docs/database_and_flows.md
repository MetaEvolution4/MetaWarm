# MetaWarm — Banco de Dados, Mapa de Telas e Fluxo Financeiro

Este documento cobre os itens **2, 4 e 5** das diretrizes pré-desenvolvimento do projeto **MetaWarm**.

---

## 2. Diagrama do Banco de Dados (PostgreSQL + Drizzle ORM)

Todas as tabelas de domínio de cliente possuem `tenant_id` (FK para `tenants.id` com `ON DELETE RESTRICT` e índices compostos iniciando por `tenant_id`). Credenciais e tokens são armazenados criptografados (`AES-256-GCM`).

```mermaid
erDiagram
    tenants ||--o{ users : "possui"
    tenants ||--o{ subscriptions : "contrata"
    tenants ||--o{ phone_accounts : "gerencia"
    tenants ||--o{ contacts : "interage"
    tenants ||--o{ groups : "autoriza"
    tenants ||--o{ invoices : "recebe"
    tenants ||--o{ notifications : "recebe"
    tenants ||--o{ audit_logs : "registra"

    roles ||--o{ users : "atribuida"
    roles ||--o{ permissions : "agrupa (via role_permissions)"

    plans ||--o{ subscriptions : "define"
    subscriptions ||--o{ invoices : "gera"
    invoices ||--o{ payments : "quita"
    payments ||--o{ payment_webhooks : "confirma"

    phone_accounts ||--o{ connection_sessions : "mantem"
    phone_accounts ||--o| network_participants : "participa"
    phone_accounts ||--o{ participant_consents : "autoriza"
    phone_accounts ||--o{ group_members : "associa (max 3)"
    phone_accounts ||--o{ account_health : "avalia"
    phone_accounts ||--o{ messages : "envia/recebe"

    groups ||--o{ group_members : "contem"

    network_participants ||--o{ test_sessions : "inicia/participa"
    test_sessions ||--o{ messages : "agrupa"
    messages ||--o{ message_events : "rastreia"

    tenants {
        uuid id PK
        string legal_name
        string document_type "CPF | CNPJ"
        string document_number UK
        string email
        string phone
        string responsible_name
        string registration_status "ACTIVE | INACTIVE | BLOCKED"
        string financial_status "CURRENT | OVERDUE | SUSPENDED | TRIAL"
        int contracted_numbers
        timestamp contracted_at
        date due_date
        timestamp created_at
    }

    users {
        uuid id PK
        uuid tenant_id FK
        uuid role_id FK
        string name
        string email UK
        string password_hash
        boolean two_factor_enabled
        string two_factor_secret_enc
        boolean is_active
        timestamp last_login_at
    }

    roles {
        uuid id PK
        string code UK "SUPER_ADMIN | ADMIN | TENANT_OWNER | TENANT_OPERATOR"
        string name
    }

    permissions {
        uuid id PK
        string code UK
        string description
    }

    plans {
        uuid id PK
        string name
        decimal price_per_number
        decimal setup_fee
        jsonb volume_discounts
        int trial_days
        int grace_period_days
        boolean is_active
    }

    subscriptions {
        uuid id PK
        uuid tenant_id FK
        uuid plan_id FK
        int quantity_numbers
        string status "TRIAL | ACTIVE | PAST_DUE | SUSPENDED | CANCELED"
        string coupon_code
        decimal custom_discount_pct
        int billing_day
        timestamp current_period_start
        timestamp current_period_end
    }

    phone_accounts {
        uuid id PK
        uuid tenant_id FK
        string internal_code UK
        string phone_e164 UK "Unicidade global (transferencia autorizada)"
        string account_name
        string provider_type "META_CLOUD | BSP | SANDBOX"
        text provider_credentials_enc
        string connection_status
        string network_status
        string financial_status
        timestamp first_connected_at
        timestamp last_connected_at
        int total_sent
        int total_received
        int total_tests
        int disconnection_count
        int error_count
    }

    connection_sessions {
        uuid id PK
        uuid tenant_id FK
        uuid phone_account_id FK
        string status
        text encrypted_session_token
        timestamp connected_at
        timestamp disconnected_at
        string disconnect_reason
    }

    network_participants {
        uuid id PK
        uuid tenant_id FK
        uuid phone_account_id FK
        string contact_alias UK "Prefixo obrigatorio me_*"
        boolean is_eligible
        boolean is_active_in_network
        timestamp joined_at
        timestamp last_activity_at
    }

    participant_consents {
        uuid id PK
        uuid tenant_id FK
        uuid phone_account_id FK
        string consent_type "NETWORK_PARTICIPATION | GROUP_JOIN | AUTOMATED_TEST"
        string scope_ref
        boolean granted
        uuid granted_by_user_id FK
        timestamp granted_at
        timestamp revoked_at
        string ip_address
    }

    contacts {
        uuid id PK
        uuid tenant_id FK
        string phone_e164
        string internal_alias UK "me_Nome_001"
        string network_status
        int interaction_count
        timestamp first_contact_at
        timestamp last_contact_at
    }

    groups {
        uuid id PK
        uuid tenant_id FK
        string external_group_id
        string name
        text description
        int participant_count
        string status
        jsonb admins
        timestamp created_at
    }

    group_members {
        uuid id PK
        uuid tenant_id FK
        uuid group_id FK
        uuid phone_account_id FK
        uuid consent_id FK
        string status "JOINED | LEFT"
        timestamp joined_at
        timestamp left_at
    }

    test_sessions {
        uuid id PK
        uuid initiator_phone_id FK
        uuid responder_phone_id FK
        string scenario_type
        string status "ACTIVE | COMPLETED | TERMINATED | FAILED"
        int turn_count
        int max_turns
        boolean is_automated_test
        timestamp started_at
        timestamp ended_at
    }

    messages {
        uuid id PK
        uuid tenant_id FK
        uuid phone_account_id FK
        uuid test_session_id FK
        string direction "OUTBOUND | INBOUND"
        string provider_message_id UK
        string reply_to_message_id
        string content_type "TEXT | IMAGE | AUDIO | DOCUMENT"
        text body
        string delivery_status "QUEUED | SENT | DELIVERED | READ | FAILED"
        string reply_status "NOT_APPLICABLE | PENDING | REPLIED | FAILED"
        boolean is_external_private
        timestamp created_at
    }

    message_events {
        uuid id PK
        uuid tenant_id FK
        uuid message_id FK
        string event_type "QUEUED | SENT | DELIVERED | FAILED | REPLY_SCHEDULED | REPLY_SENT"
        jsonb payload
        timestamp occurred_at
    }

    account_health {
        uuid id PK
        uuid tenant_id FK
        uuid phone_account_id FK
        int score "0 a 100"
        string classification "CRITICAL | UNSTABLE | REGULAR | GOOD | EXCELLENT"
        decimal availability_pct
        decimal delivery_rate_pct
        int recent_disconnections
        int integration_errors
        boolean has_provider_restriction
        timestamp calculated_at
    }

    invoices {
        uuid id PK
        uuid tenant_id FK
        uuid subscription_id FK
        decimal amount
        decimal discount_amount
        string status "PENDING | PAID | OVERDUE | CANCELED"
        date due_date
        timestamp paid_at
        string payment_method "PIX | PIX_AUTO | BOLETO | CARD"
        string gateway_invoice_id
    }

    payments {
        uuid id PK
        uuid tenant_id FK
        uuid invoice_id FK
        decimal amount
        string method
        string status "PENDING | CONFIRMED | FAILED | REFUNDED"
        string gateway_payment_id UK
        boolean is_manual
        timestamp confirmed_at
    }

    payment_webhooks {
        uuid id PK
        string gateway
        string external_event_id UK "Idempotencia"
        string event_type
        jsonb raw_payload
        boolean signature_valid
        string processing_status "PROCESSED | IGNORED | FAILED"
        timestamp received_at
    }

    notifications {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        string event_type
        string channel "IN_APP | EMAIL"
        string title
        text body
        boolean is_read
        timestamp created_at
    }

    audit_logs {
        uuid id PK
        uuid tenant_id FK
        uuid actor_user_id FK
        string action
        string entity_type
        string entity_id
        jsonb before_state
        jsonb after_state
        string ip_address
        timestamp created_at
    }

    system_settings {
        uuid id PK
        string key UK
        jsonb value
        string description
        timestamp updated_at
    }

    job_executions {
        uuid id PK
        string queue_name
        string job_id
        string job_name
        string status "RUNNING | COMPLETED | FAILED | RETRIED"
        int attempts
        text error_message
        timestamp started_at
        timestamp finished_at
    }
```

### Entidades Complementares de Segurança e Comércio
Além das 24 entidades principais acima, o schema inclui tabelas auxiliares padronizadas:
- `user_sessions` (controle e revogação de refresh tokens/dispositivos ativos).
- `role_permissions` (tabela pivô N:N entre `roles` e `permissions`).
- `coupons` (cupons promocionais com validade, limite de uso e desconto percentual/fixo).
- `notification_preferences` (preferências por cliente para cada um dos 11 eventos de notificação).
- `conversation_scenarios` (biblioteca de cenários cadastrados para o simulador de testes).

---

## 4. Mapa de Telas

O layout segue a estrutura de cartões e navegação da imagem de referência fornecida, adotando a diretriz visual da **Seção 10**: fundo claro (`#F8FAFC`), cartões brancos (`#FFFFFF`), bordas arredondadas (`16px`) e elementos de destaque em roxo (`#7C3AED`), com alternância opcional para tema escuro.

```mermaid
flowchart TD
    Auth["Autenticação"]
    Auth --> Login["Login + 2FA (TOTP)"]
    Auth --> Register["Cadastro de Cliente (PF/PJ)"]
    Auth --> Recovery["Recuperação de Senha"]

    Client["Painel Principal do Cliente"]
    Client --> TopBar["Barra Superior: Status Geral da Rede + Botões Ligar/Desligar Rede + Indicador Live + Notificações"]
    Client --> KPIs["Grade de 9 KPIs em Tempo Real + KPIs de Auto-Resposta (Recebidas/Respondidas/Pendentes/Falhas/%)"]
    Client --> Tabs["Abas do Cliente"]

    Tabs --> T1["1. Chips (Cartões por número: Conectar/Desconectar/Reconectar, Toggle Rede, Score Saúde 0-100, Enviadas/Recebidas, Config, Remover)"]
    Tabs --> T2["2. Grupos (Associação até 3 grupos autorizados, Consentimento, Entrar/Sair, Histórico)"]
    Tabs --> T3["3. Atividade (Feed em tempo real de sessões de teste, mensagens, status de auto-resposta, filtros)"]
    Tabs --> T4["4. Estatísticas (Gráficos por número e período: Hoje/Ontem/7d/15d/30d/Custom + Exportação CSV/Excel)"]
    Tabs --> T5["5. Financeiro (Plano atual, faturas, Pix/Boleto/Cartão, regularização de inadimplência)"]
    Tabs --> T6["6. Como funciona (Guia operacional, regras de consentimento, status e conformidade)"]
    Tabs --> T7["7. Configurações (Dados da empresa, 2FA, sessões ativas, preferências de notificação, LGPD)"]

    Admin["Painel Administrativo Geral (MetaWarm)"]
    Admin --> A1["Dashboard Executivo (MRR, Receita, Inadimplência, Churn, Custo/Número, Infra)"]
    Admin --> A2["Gestão de Clientes (CRUD, Suspender/Reativar com motivo, Planos, Descontos, Vencimentos)"]
    Admin --> A3["Financeiro Global (Cobranças, Baixa Manual, Webhooks, Cupons, Planos)"]
    Admin --> A4["Rede & Operação (Limites operacionais, Falhas de integração, Filas BullMQ)"]
    Admin --> A5["Auditoria & Permissões (Audit Logs, RBAC, Configurações Globais)"]
```

---

## 5. Fluxo Financeiro e Bloqueio Automático por Inadimplência

```mermaid
flowchart TD
    Start["Início do Ciclo de Cobrança (Cron BullMQ)"] --> Calc["Calcular Valor: (Qtd Números × Preço) - Desconto Volume - Cupom + Pro-rata"]
    Calc --> GenInv["Gerar Invoice (PENDING) + Cobrança no Gateway (Pix / Pix Auto / Boleto / Cartão)"]
    GenInv --> NotifGen["Notificar Cliente (Cobrança gerada + Vencimento próximo)"]

    NotifGen --> WaitPay{"Pagamento confirmado via Webhook?"}
    WaitPay -->|Sim| Idemp["Validar Assinatura HMAC + Checar payment_webhooks (Idempotência)"]
    Idemp --> PayOK["Registrar Payment (CONFIRMED) + Baixa da Invoice (PAID)"]
    PayOK --> CheckSusp{"Cliente estava suspenso?"}
    CheckSusp -->|Não| Done["Notificar Pagamento Confirmado"]
    CheckSusp -->|Sim| Reactivate["1. Remover suspensão\n2. Restabelecer elegibilidade\n3. Verificar conexões\n4. Restaurar participação previamente autorizada\n5. Notificar & Auditar"]

    WaitPay -->|Não - Venceu| Overdue["Marcar Invoice OVERDUE + Notificar Atraso"]
    Overdue --> Grace{"Passou do período de tolerância?"}
    Grace -->|Não| WaitPay
    Grace -->|Sim| Suspend["1. Suspender assinatura e números no MetaWarm\n2. Remover números da Rede Compartilhada\n3. Cancelar sessões/filas de teste pendentes\n4. Bloquear novas atividades na rede\n5. Registrar motivo em audit_logs\n6. Exibir opção de regularização (WhatsApp pessoal permanece intacto)"]
    Suspend --> WaitPay
```
