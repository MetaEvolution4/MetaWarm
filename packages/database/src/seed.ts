import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { createDb, roles, permissions, rolePermissions, plans, systemSettings, users, conversationScenarios } from './index';
import { eq } from 'drizzle-orm';

async function seed() {
  const { db, pool } = createDb();
  console.log('[MetaWarm Seed] Starting baseline production seed...');

  // 1. Roles
  const roleDefs = [
    { code: 'SUPER_ADMIN', name: 'Super Administrador', description: 'Acesso total à plataforma MetaWarm' },
    { code: 'ADMIN', name: 'Administrador', description: 'Gestão comercial, financeira e operacional' },
    { code: 'TENANT_OWNER', name: 'Titular da Conta', description: 'Administrador da conta do cliente' },
    { code: 'TENANT_OPERATOR', name: 'Operador', description: 'Operação de números, grupos e testes' },
  ];

  const roleMap = new Map<string, string>();
  for (const r of roleDefs) {
    const existing = await db.select().from(roles).where(eq(roles.code, r.code)).limit(1);
    if (existing.length > 0) {
      roleMap.set(r.code, existing[0].id);
    } else {
      const [inserted] = await db.insert(roles).values(r).returning();
      roleMap.set(r.code, inserted.id);
    }
  }

  // 2. Permissions
  const permCodes = [
    'phones:read', 'phones:write', 'phones:connect', 'phones:network',
    'groups:read', 'groups:write',
    'tests:read', 'tests:run',
    'analytics:read', 'analytics:export',
    'billing:read', 'billing:pay',
    'settings:read', 'settings:write',
    'admin:dashboard', 'admin:tenants', 'admin:billing', 'admin:audit', 'admin:settings',
  ];

  const permMap = new Map<string, string>();
  for (const code of permCodes) {
    const existing = await db.select().from(permissions).where(eq(permissions.code, code)).limit(1);
    if (existing.length > 0) {
      permMap.set(code, existing[0].id);
    } else {
      const [inserted] = await db.insert(permissions).values({ code, description: `Permissão ${code}` }).returning();
      permMap.set(code, inserted.id);
    }
  }

  // Assign all permissions to SUPER_ADMIN
  const superAdminRoleId = roleMap.get('SUPER_ADMIN')!;
  for (const permId of permMap.values()) {
    await db
      .insert(rolePermissions)
      .values({ roleId: superAdminRoleId, permissionId: permId })
      .onConflictDoNothing();
  }

  // 3. Default Commercial Plans (configurable by Admin)
  const defaultPlans = [
    {
      code: 'STARTER',
      name: 'Starter',
      description: 'Ideal para equipes iniciando validação e monitoramento de números WhatsApp.',
      pricePerNumber: '49.90',
      setupFee: '0.00',
      volumeDiscounts: [
        { minNumbers: 5, discountPct: 10 },
        { minNumbers: 10, discountPct: 15 },
      ],
      trialDays: 7,
      gracePeriodDays: 3,
      proRataEnabled: true,
    },
    {
      code: 'BUSINESS',
      name: 'Business',
      description: 'Para operações comerciais com múltiplos números, grupos autorizados e relatórios avançados.',
      pricePerNumber: '39.90',
      setupFee: '0.00',
      volumeDiscounts: [
        { minNumbers: 10, discountPct: 10 },
        { minNumbers: 25, discountPct: 20 },
      ],
      trialDays: 7,
      gracePeriodDays: 5,
      proRataEnabled: true,
    },
    {
      code: 'ENTERPRISE',
      name: 'Enterprise',
      description: 'Alta escala com SLA dedicado, descontos progressivos e suporte prioritário.',
      pricePerNumber: '29.90',
      setupFee: '0.00',
      volumeDiscounts: [
        { minNumbers: 50, discountPct: 15 },
        { minNumbers: 100, discountPct: 25 },
      ],
      trialDays: 14,
      gracePeriodDays: 7,
      proRataEnabled: true,
    },
  ];

  for (const p of defaultPlans) {
    await db.insert(plans).values(p).onConflictDoNothing({ target: plans.code });
  }

  // 4. Default System Settings
  const defaultSettings = [
    {
      key: 'operational_limits',
      value: {
        maxTestTurnsPerSession: 6,
        minSecondsBetweenTurns: 5,
        maxDailyTestMessagesPerPhone: 120,
        autoReplyMaxRetries: 5,
        operationalCostPerNumberBrl: 8.5,
      },
      description: 'Limites operacionais globais de testes, auto-resposta e custo operacional por número',
    },
    {
      key: 'billing_defaults',
      value: {
        defaultGracePeriodDays: 3,
        notifyDaysBeforeDue: 3,
        pixAutoEnabled: true,
      },
      description: 'Parâmetros padrão do motor financeiro e inadimplência',
    },
  ];

  for (const s of defaultSettings) {
    await db.insert(systemSettings).values(s).onConflictDoNothing({ target: systemSettings.key });
  }

  // 5. Default Conversation Scenarios (Technical Test Library)
  const existingScenarios = await db.select().from(conversationScenarios).limit(1);
  if (existingScenarios.length === 0) {
    await db.insert(conversationScenarios).values([
      {
        scenarioType: 'GREETING',
        title: 'Saudação Técnica',
        prompts: [
          '[Teste Automatizado MetaWarm] Olá! Validando conectividade e entrega de mensagem de saudação.',
          '[Teste Automatizado MetaWarm] Bom dia! Confirmando recebimento no canal autorizado.',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Olá! Mensagem de saudação recebida com sucesso pelo canal de testes.',
          '[Resposta Automática MetaWarm] Bom dia! Conexão ativa e resposta automática confirmada.',
        ],
      },
      {
        scenarioType: 'COMMERCIAL_SUPPORT',
        title: 'Atendimento Comercial',
        prompts: [
          '[Teste Automatizado MetaWarm] Gostaria de confirmar os horários de atendimento comercial disponíveis.',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Nosso atendimento comercial opera de segunda a sexta, das 08h às 18h. Como posso ajudar?',
        ],
      },
      {
        scenarioType: 'QA',
        title: 'Perguntas e Respostas',
        prompts: [
          '[Teste Automatizado MetaWarm] Qual é o prazo médio para emissão de relatório técnico de conectividade?',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Os relatórios técnicos são gerados em tempo real e podem ser exportados em CSV ou Excel a qualquer momento.',
        ],
      },
      {
        scenarioType: 'PRODUCT_INFO',
        title: 'Informações sobre Produtos',
        prompts: [
          '[Teste Automatizado MetaWarm] Poderia informar quais recursos estão inclusos no plano Business?',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] O plano Business inclui monitoramento 24/7, métricas de saúde, grupos autorizados e exportação de indicadores.',
        ],
      },
      {
        scenarioType: 'SERVICE_CONFIRMATION',
        title: 'Confirmação de Atendimento',
        prompts: [
          '[Teste Automatizado MetaWarm] Confirmando protocolo de teste #MW-CHECK para validação de entrega.',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Protocolo #MW-CHECK confirmado e registrado com sucesso na sessão de teste.',
        ],
      },
      {
        scenarioType: 'CONVERSATION_CLOSURE',
        title: 'Encerramento de Conversa',
        prompts: [
          '[Teste Automatizado MetaWarm] Obrigado pela validação! Podemos encerrar esta sessão técnica.',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Perfeito! Sessão técnica validada e encerrada conforme esperado.',
        ],
      },
      {
        scenarioType: 'DELIVERY_TEST',
        title: 'Teste de Entrega',
        prompts: [
          '[Teste Automatizado MetaWarm] Ping de verificação de entrega e latência de webhook.',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Pong! Entrega validada com confirmação de recebimento.',
        ],
      },
      {
        scenarioType: 'MEDIA_TEST',
        title: 'Teste de Mídia',
        prompts: [
          '[Teste Automatizado MetaWarm] Enviando payload de validação de mídia (documento/imagem de teste).',
        ],
        fallbackReplies: [
          '[Resposta Automática MetaWarm] Payload de mídia recebido e validado corretamente.',
        ],
      },
    ]);
  }

  // 6. Initial Platform Super Admin (only if not exists)
  const adminEmail = process.env.INITIAL_ADMIN_EMAIL || 'admin@metawarm.com.br';
  const adminPassword = process.env.INITIAL_ADMIN_PASSWORD || 'ChangeMe@2026!';
  const existingAdmin = await db.select().from(users).where(eq(users.email, adminEmail)).limit(1);
  if (existingAdmin.length === 0) {
    const passwordHash = await bcrypt.hash(adminPassword, 12);
    await db.insert(users).values({
      tenantId: null,
      roleId: superAdminRoleId,
      name: 'Administrador MetaWarm',
      email: adminEmail,
      passwordHash,
      isActive: true,
    });
    console.log(`[MetaWarm Seed] Super Admin created: ${adminEmail}`);
  }

  console.log('[MetaWarm Seed] Baseline seed completed.');
  await pool.end();
}

seed().catch((err) => {
  console.error('[MetaWarm Seed] Error:', err);
  process.exit(1);
});
