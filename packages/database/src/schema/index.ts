import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  decimal,
  timestamp,
  date,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ==========================================
// 1. RBAC & TENANTS & USERS & SESSIONS
// ==========================================

export const roles = pgTable('roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const permissions = pgTable('permissions', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 100 }).notNull().unique(),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('uq_role_permissions').on(t.roleId, t.permissionId)],
);

export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    legalName: varchar('legal_name', { length: 200 }).notNull(),
    documentType: varchar('document_type', { length: 10 }).notNull(), // CPF | CNPJ
    documentNumber: varchar('document_number', { length: 20 }).notNull().unique(),
    email: varchar('email', { length: 180 }).notNull(),
    phone: varchar('phone', { length: 30 }).notNull(),
    responsibleName: varchar('responsible_name', { length: 160 }).notNull(),
    registrationStatus: varchar('registration_status', { length: 30 }).notNull().default('ACTIVE'),
    financialStatus: varchar('financial_status', { length: 30 }).notNull().default('TRIAL'),
    contractedNumbers: integer('contracted_numbers').notNull().default(1),
    contractedAt: timestamp('contracted_at', { withTimezone: true }).defaultNow().notNull(),
    dueDate: date('due_date'),
    networkMasterEnabled: boolean('network_master_enabled').notNull().default(false),
    blockReason: text('block_reason'),
    dataRetentionDays: integer('data_retention_days').notNull().default(365),
    gatewayCustomerId: varchar('gateway_customer_id', { length: 120 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_tenants_financial_status').on(t.financialStatus),
    index('idx_tenants_registration_status').on(t.registrationStatus),
  ],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }), // null for platform super-admins
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 160 }).notNull(),
    email: varchar('email', { length: 180 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    twoFactorSecretEnc: text('two_factor_secret_enc'),
    twoFactorBackupCodesEnc: text('two_factor_backup_codes_enc'),
    passwordResetTokenHash: text('password_reset_token_hash'),
    passwordResetExpiresAt: timestamp('password_reset_expires_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_users_tenant').on(t.tenantId)],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    userAgent: text('user_agent'),
    ipAddress: varchar('ip_address', { length: 64 }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_user_sessions_user').on(t.userId)],
);

// ==========================================
// 2. PLANS, COUPONS, SUBSCRIPTIONS, BILLING
// ==========================================

export const plans = pgTable('plans', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 60 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  description: text('description'),
  pricePerNumber: decimal('price_per_number', { precision: 10, scale: 2 }).notNull(),
  setupFee: decimal('setup_fee', { precision: 10, scale: 2 }).notNull().default('0.00'),
  volumeDiscounts: jsonb('volume_discounts').$type<Array<{ minNumbers: number; discountPct: number }>>().default([]),
  trialDays: integer('trial_days').notNull().default(7),
  gracePeriodDays: integer('grace_period_days').notNull().default(3),
  proRataEnabled: boolean('pro_rata_enabled').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const coupons = pgTable('coupons', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  discountType: varchar('discount_type', { length: 20 }).notNull(), // PERCENT | FIXED
  discountValue: decimal('discount_value', { precision: 10, scale: 2 }).notNull(),
  maxUses: integer('max_uses'),
  currentUses: integer('current_uses').notNull().default(0),
  validUntil: timestamp('valid_until', { withTimezone: true }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    quantityNumbers: integer('quantity_numbers').notNull().default(1),
    status: varchar('status', { length: 30 }).notNull().default('TRIAL'),
    couponCode: varchar('coupon_code', { length: 50 }),
    customDiscountPct: decimal('custom_discount_pct', { precision: 5, scale: 2 }).notNull().default('0.00'),
    billingDay: integer('billing_day').notNull().default(10),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).defaultNow().notNull(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    gatewaySubscriptionId: varchar('gateway_subscription_id', { length: 120 }),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    suspensionReason: text('suspension_reason'),
    canceledAt: timestamp('canceled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_subscriptions_tenant').on(t.tenantId),
    index('idx_subscriptions_status').on(t.status),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'restrict' }),
    referencePeriod: varchar('reference_period', { length: 20 }).notNull(), // YYYY-MM
    subtotalAmount: decimal('subtotal_amount', { precision: 10, scale: 2 }).notNull(),
    discountAmount: decimal('discount_amount', { precision: 10, scale: 2 }).notNull().default('0.00'),
    totalAmount: decimal('total_amount', { precision: 10, scale: 2 }).notNull(),
    status: varchar('status', { length: 30 }).notNull().default('PENDING'),
    dueDate: date('due_date').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paymentMethod: varchar('payment_method', { length: 30 }).notNull().default('PIX'),
    gatewayInvoiceId: varchar('gateway_invoice_id', { length: 140 }),
    paymentUrl: text('payment_url'),
    pixQrCode: text('pix_qr_code'),
    pixCopyPaste: text('pix_copy_paste'),
    boletoBarcode: text('boleto_barcode'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_invoices_tenant_status').on(t.tenantId, t.status),
    index('idx_invoices_due_date').on(t.dueDate),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    amount: decimal('amount', { precision: 10, scale: 2 }).notNull(),
    method: varchar('method', { length: 30 }).notNull(),
    status: varchar('status', { length: 30 }).notNull().default('PENDING'),
    gatewayPaymentId: varchar('gateway_payment_id', { length: 140 }).unique(),
    isManual: boolean('is_manual').notNull().default(false),
    recordedByUserId: uuid('recorded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_payments_tenant').on(t.tenantId), index('idx_payments_invoice').on(t.invoiceId)],
);

export const paymentWebhooks = pgTable(
  'payment_webhooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    gateway: varchar('gateway', { length: 50 }).notNull(),
    externalEventId: varchar('external_event_id', { length: 180 }).notNull(),
    eventType: varchar('event_type', { length: 80 }).notNull(),
    rawPayload: jsonb('raw_payload').notNull(),
    signatureValid: boolean('signature_valid').notNull().default(false),
    processingStatus: varchar('processing_status', { length: 30 }).notNull().default('RECEIVED'),
    errorMessage: text('error_message'),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('uq_payment_webhooks_idempotency').on(t.gateway, t.externalEventId)],
);

// ==========================================
// 3. PHONE ACCOUNTS, CONNECTIONS, NETWORK, CONSENTS
// ==========================================

export const phoneAccounts = pgTable(
  'phone_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    internalCode: varchar('internal_code', { length: 40 }).notNull().unique(),
    phoneE164: varchar('phone_e164', { length: 25 }).notNull().unique(), // Global uniqueness (authorized transfer required)
    accountName: varchar('account_name', { length: 120 }).notNull(),
    providerType: varchar('provider_type', { length: 30 }).notNull().default('SANDBOX'),
    providerPhoneNumberId: varchar('provider_phone_number_id', { length: 120 }),
    providerCredentialsEnc: text('provider_credentials_enc'),
    connectionStatus: varchar('connection_status', { length: 40 }).notNull().default('AWAITING_CONNECTION'),
    networkStatus: varchar('network_status', { length: 40 }).notNull().default('OUT_OF_NETWORK'),
    previousNetworkStatus: varchar('previous_network_status', { length: 40 }), // Used to restore after delinquency resolution
    financialStatus: varchar('financial_status', { length: 30 }).notNull().default('CURRENT'),
    firstConnectedAt: timestamp('first_connected_at', { withTimezone: true }),
    lastConnectedAt: timestamp('last_connected_at', { withTimezone: true }),
    lastDisconnectedAt: timestamp('last_disconnected_at', { withTimezone: true }),
    totalMessagesSent: integer('total_messages_sent').notNull().default(0),
    totalMessagesReceived: integer('total_messages_received').notNull().default(0),
    totalTestsExecuted: integer('total_tests_executed').notNull().default(0),
    disconnectionCount: integer('disconnection_count').notNull().default(0),
    errorCount: integer('error_count').notNull().default(0),
    lastErrorMessage: text('last_error_message'),
    settings: jsonb('settings').$type<{
      dailyMessageLimit?: number;
      autoReplyEnabled?: boolean;
      preferredScenarios?: string[];
    }>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_phone_accounts_tenant').on(t.tenantId),
    index('idx_phone_accounts_status').on(t.connectionStatus, t.networkStatus),
  ],
);

export const connectionSessions = pgTable(
  'connection_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneAccountId: uuid('phone_account_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 40 }).notNull(),
    encryptedSessionToken: text('encrypted_session_token'),
    connectedAt: timestamp('connected_at', { withTimezone: true }).defaultNow().notNull(),
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
    disconnectReason: text('disconnect_reason'),
    errorDetails: text('error_details'),
  },
  (t) => [index('idx_conn_sessions_phone').on(t.phoneAccountId)],
);

export const networkParticipants = pgTable(
  'network_participants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneAccountId: uuid('phone_account_id')
      .notNull()
      .unique()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    contactAlias: varchar('contact_alias', { length: 60 }).notNull().unique(), // Mandatory prefix me_*
    aliasSequence: integer('alias_sequence').notNull().unique(),
    isEligible: boolean('is_eligible').notNull().default(false),
    isActiveInNetwork: boolean('is_active_in_network').notNull().default(false),
    joinedAt: timestamp('joined_at', { withTimezone: true }),
    leftAt: timestamp('left_at', { withTimezone: true }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_network_participants_active').on(t.isActiveInNetwork, t.isEligible),
    index('idx_network_participants_tenant').on(t.tenantId),
  ],
);

export const participantConsents = pgTable(
  'participant_consents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneAccountId: uuid('phone_account_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    consentType: varchar('consent_type', { length: 50 }).notNull(), // NETWORK_PARTICIPATION | GROUP_JOIN | AUTOMATED_TEST
    scopeRef: varchar('scope_ref', { length: 120 }),
    granted: boolean('granted').notNull().default(true),
    grantedByUserId: uuid('granted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ipAddress: varchar('ip_address', { length: 64 }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('idx_consents_phone_type').on(t.phoneAccountId, t.consentType)],
);

// ==========================================
// 4. CONTACTS (me_*) & GROUPS
// ==========================================

export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneE164: varchar('phone_e164', { length: 25 }).notNull(),
    internalAlias: varchar('internal_alias', { length: 60 }).notNull(), // me_*
    networkStatus: varchar('network_status', { length: 40 }).notNull().default('PARTICIPATING'),
    interactionCount: integer('interaction_count').notNull().default(0),
    firstContactAt: timestamp('first_contact_at', { withTimezone: true }).defaultNow().notNull(),
    lastContactAt: timestamp('last_contact_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_contacts_tenant_phone').on(t.tenantId, t.phoneE164),
    index('idx_contacts_alias').on(t.internalAlias),
  ],
);

export const groups = pgTable(
  'groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    externalGroupId: varchar('external_group_id', { length: 120 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    description: text('description'),
    participantCount: integer('participant_count').notNull().default(0),
    status: varchar('status', { length: 30 }).notNull().default('ACTIVE'),
    admins: jsonb('admins').$type<string[]>().default([]),
    activityHistory: jsonb('activity_history').$type<Array<{ at: string; event: string; actor?: string }>>().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_groups_tenant').on(t.tenantId)],
);

export const groupMembers = pgTable(
  'group_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    phoneAccountId: uuid('phone_account_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    consentId: uuid('consent_id')
      .notNull()
      .references(() => participantConsents.id, { onDelete: 'restrict' }),
    status: varchar('status', { length: 20 }).notNull().default('JOINED'), // JOINED | LEFT
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_group_members_phone_status').on(t.phoneAccountId, t.status),
    index('idx_group_members_group').on(t.groupId),
  ],
);

// ==========================================
// 5. TEST CONVERSATION ENGINE, MESSAGES, HEALTH
// ==========================================

export const conversationScenarios = pgTable('conversation_scenarios', {
  id: uuid('id').defaultRandom().primaryKey(),
  scenarioType: varchar('scenario_type', { length: 50 }).notNull(),
  title: varchar('title', { length: 160 }).notNull(),
  prompts: jsonb('prompts').$type<string[]>().notNull(),
  fallbackReplies: jsonb('fallback_replies').$type<string[]>().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const testSessions = pgTable(
  'test_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    initiatorTenantId: uuid('initiator_tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    responderTenantId: uuid('responder_tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    initiatorPhoneId: uuid('initiator_phone_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    responderPhoneId: uuid('responder_phone_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    scenarioType: varchar('scenario_type', { length: 50 }).notNull(),
    status: varchar('status', { length: 30 }).notNull().default('ACTIVE'), // ACTIVE | COMPLETED | TERMINATED | FAILED
    turnCount: integer('turn_count').notNull().default(0),
    maxTurns: integer('max_turns').notNull().default(6),
    isAutomatedTest: boolean('is_automated_test').notNull().default(true),
    terminationReason: text('termination_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_test_sessions_status').on(t.status),
    index('idx_test_sessions_phones').on(t.initiatorPhoneId, t.responderPhoneId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneAccountId: uuid('phone_account_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    peerPhoneAccountId: uuid('peer_phone_account_id').references(() => phoneAccounts.id, { onDelete: 'set null' }),
    testSessionId: uuid('test_session_id').references(() => testSessions.id, { onDelete: 'set null' }),
    direction: varchar('direction', { length: 20 }).notNull(), // OUTBOUND | INBOUND
    providerMessageId: varchar('provider_message_id', { length: 160 }).unique(),
    replyToMessageId: uuid('reply_to_message_id'),
    contentType: varchar('content_type', { length: 30 }).notNull().default('TEXT'),
    body: text('body').notNull(),
    mediaUrl: text('media_url'),
    deliveryStatus: varchar('delivery_status', { length: 30 }).notNull().default('QUEUED'),
    replyStatus: varchar('reply_status', { length: 30 }).notNull().default('NOT_APPLICABLE'), // NOT_APPLICABLE | PENDING | REPLIED | FAILED
    replyAttempts: integer('reply_attempts').notNull().default(0),
    isAutomatedTest: boolean('is_automated_test').notNull().default(true),
    isExternalPrivate: boolean('is_external_private').notNull().default(false),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_messages_tenant_created').on(t.tenantId, t.createdAt),
    index('idx_messages_phone_reply').on(t.phoneAccountId, t.replyStatus),
    index('idx_messages_session').on(t.testSessionId),
  ],
);

export const messageEvents = pgTable(
  'message_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    eventType: varchar('event_type', { length: 50 }).notNull(),
    payload: jsonb('payload').default({}),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_message_events_msg').on(t.messageId)],
);

export const accountHealth = pgTable(
  'account_health',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    phoneAccountId: uuid('phone_account_id')
      .notNull()
      .references(() => phoneAccounts.id, { onDelete: 'cascade' }),
    score: integer('score').notNull(), // 0..100
    classification: varchar('classification', { length: 30 }).notNull(),
    availabilityPct: decimal('availability_pct', { precision: 5, scale: 2 }).notNull(),
    deliveryRatePct: decimal('delivery_rate_pct', { precision: 5, scale: 2 }).notNull(),
    recentDisconnections: integer('recent_disconnections').notNull().default(0),
    integrationErrors: integer('integration_errors').notNull().default(0),
    hasProviderRestriction: boolean('has_provider_restriction').notNull().default(false),
    calculatedAt: timestamp('calculated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_account_health_phone_calc').on(t.phoneAccountId, t.calculatedAt)],
);

// ==========================================
// 6. NOTIFICATIONS, AUDIT, SETTINGS, JOBS
// ==========================================

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    eventType: varchar('event_type', { length: 60 }).notNull(),
    channel: varchar('channel', { length: 20 }).notNull().default('IN_APP'), // IN_APP | EMAIL
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body').notNull(),
    metadata: jsonb('metadata').default({}),
    isRead: boolean('is_read').notNull().default(false),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_notifications_tenant_read').on(t.tenantId, t.isRead)],
);

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    eventType: varchar('event_type', { length: 60 }).notNull(),
    inAppEnabled: boolean('in_app_enabled').notNull().default(true),
    emailEnabled: boolean('email_enabled').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_notif_pref_tenant_event').on(t.tenantId, t.eventType)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 100 }).notNull(),
    entityType: varchar('entity_type', { length: 60 }).notNull(),
    entityId: varchar('entity_id', { length: 100 }),
    beforeState: jsonb('before_state'),
    afterState: jsonb('after_state'),
    ipAddress: varchar('ip_address', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_audit_logs_tenant_created').on(t.tenantId, t.createdAt),
    index('idx_audit_logs_action').on(t.action),
  ],
);

export const systemSettings = pgTable('system_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  key: varchar('key', { length: 100 }).notNull().unique(),
  value: jsonb('value').notNull(),
  description: text('description'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const jobExecutions = pgTable(
  'job_executions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    queueName: varchar('queue_name', { length: 80 }).notNull(),
    jobId: varchar('job_id', { length: 120 }).notNull(),
    jobName: varchar('job_name', { length: 100 }).notNull(),
    status: varchar('status', { length: 30 }).notNull(),
    attempts: integer('attempts').notNull().default(1),
    payloadSummary: jsonb('payload_summary'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('idx_job_executions_queue_status').on(t.queueName, t.status)],
);
