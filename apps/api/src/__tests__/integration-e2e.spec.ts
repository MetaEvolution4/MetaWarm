import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../app.module';
import { NetworkService } from '../modules/network/network.service';
import { BillingService } from '../modules/billing/billing.service';
import { DatabaseService } from '../common/database.service';
import { messages, eq } from '@metawarm/database';

jest.setTimeout(30000);

describe('MetaWarm End-to-End Integration, Multi-Tenant Isolation & Section 23 Auto-Reply', () => {
  let app: INestApplication;
  let networkService: NetworkService;
  let billingService: BillingService;
  let databaseService: DatabaseService;

  const suffix = Date.now().toString().slice(-6);
  let tokenA = '';
  let tokenB = '';
  let tenantAId = '';
  let phoneA1Id = '';
  let phoneB1Id = '';

  beforeAll(async () => {
    process.env.RUN_WORKERS_INLINE = 'true';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    networkService = app.get(NetworkService);
    billingService = app.get(BillingService);
    databaseService = app.get(DatabaseService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('registers Tenant A and Tenant B with isolated accounts', async () => {
    const resA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        legalName: `Empresa Alpha ${suffix}`,
        documentType: 'CNPJ',
        documentNumber: `11222333${suffix}`,
        email: `alpha_${suffix}@test.metawarm.local`,
        phone: '+5511999990001',
        responsibleName: 'Alpha Owner',
        password: 'StrongPassword@2026',
        planCode: 'STARTER',
        contractedNumbers: 2,
      })
      .expect(201);

    tokenA = resA.body.accessToken;
    tenantAId = resA.body.user.tenantId;
    expect(tokenA).toBeTruthy();

    const resB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        legalName: `Empresa Beta ${suffix}`,
        documentType: 'CNPJ',
        documentNumber: `44555666${suffix}`,
        email: `beta_${suffix}@test.metawarm.local`,
        phone: '+5511999990002',
        responsibleName: 'Beta Owner',
        password: 'StrongPassword@2026',
        planCode: 'STARTER',
        contractedNumbers: 2,
      })
      .expect(201);

    tokenB = resB.body.accessToken;
    expect(tokenB).toBeTruthy();
  });

  it('enforces global phone uniqueness and multi-tenant isolation', async () => {
    const phoneA = `+5511910${suffix}`;
    const phoneB = `+5511920${suffix}`;

    const createA = await request(app.getHttpServer())
      .post('/api/phones')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ phoneE164: phoneA, accountName: 'Alpha Chip 01', providerType: 'SANDBOX' })
      .expect(201);
    phoneA1Id = createA.body.id;
    expect(createA.body.contactAlias).toMatch(/^me_/);

    // Tenant B MUST NOT register Tenant A's phone without authorized transfer
    await request(app.getHttpServer())
      .post('/api/phones')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ phoneE164: phoneA, accountName: 'Duplicate Attempt', providerType: 'SANDBOX' })
      .expect(409);

    // Tenant B MUST NOT connect/access Tenant A's phone
    await request(app.getHttpServer())
      .post(`/api/phones/${phoneA1Id}/connect`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // Tenant B registers its own phone
    const createB = await request(app.getHttpServer())
      .post('/api/phones')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ phoneE164: phoneB, accountName: 'Beta Chip 01', providerType: 'SANDBOX' })
      .expect(201);
    phoneB1Id = createB.body.id;
  });

  it('connects both phones, joins shared network with consent, and achieves 100% auto-reply (Section 23)', async () => {
    await request(app.getHttpServer())
      .post(`/api/phones/${phoneA1Id}/connect`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/phones/${phoneB1Id}/connect`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(201);

    // Joining without consent must fail
    await request(app.getHttpServer())
      .post(`/api/phones/${phoneA1Id}/network`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ participate: true, consentAccepted: false })
      .expect(400);

    // Join with consent
    await request(app.getHttpServer())
      .post(`/api/phones/${phoneA1Id}/network`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ participate: true, consentAccepted: true })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/phones/${phoneB1Id}/network`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ participate: true, consentAccepted: true })
      .expect(201);

    // Start authorized test session from A1 to B1
    const startRes = await request(app.getHttpServer())
      .post('/api/network/tests/start')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        initiatorPhoneId: phoneA1Id,
        responderPhoneId: phoneB1Id,
        scenarioType: 'GREETING',
        customMessage: 'Olá! Testando entrega e auto-resposta obrigatória.',
      })
      .expect(201);

    expect(startRes.body.session.id).toBeTruthy();

    // Wait briefly for BullMQ auto-reply worker to complete
    await new Promise((r) => setTimeout(r, 2000));

    // Verify external private message is NEVER auto-replied
    const extRes = await networkService.ingestInboundMessage({
      recipientPhoneId: phoneB1Id,
      senderPhoneE164: '+5511977770000',
      providerMessageId: `ext_priv_${suffix}`,
      body: 'Oi amigo, mensagem pessoal externa',
      isExternalPrivate: true,
    });
    expect(extRes.autoReplyQueued).toBe(false);

    // Verify B's test message was replied
    const sessionMsgs = await databaseService.db
      .select()
      .from(messages)
      .where(eq(messages.testSessionId, startRes.body.session.id));

    const repliedInbound = sessionMsgs.filter((m) => m.direction === 'INBOUND' && m.replyStatus === 'REPLIED');
    expect(repliedInbound.length).toBeGreaterThanOrEqual(1);
  });

  it('processes Asaas webhook idempotently and handles delinquency suspension & reactivation', async () => {
    const invRes = await request(app.getHttpServer())
      .post('/api/billing/invoices/generate')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ method: 'PIX' })
      .expect(201);

    const gatewayId = invRes.body.gatewayInvoiceId;
    expect(gatewayId).toBeTruthy();

    // Simulate delinquency suspension
    await billingService.suspendTenantForDelinquency(tenantAId, 'Teste automatizado de inadimplência');

    // Confirm payment via Asaas webhook (1st call)
    const wh1 = await request(app.getHttpServer())
      .post('/api/billing/webhooks/asaas')
      .set('asaas-access-token', process.env.ASAAS_WEBHOOK_TOKEN || 'metawarm_asaas_webhook_secret')
      .send({
        id: `evt_${suffix}`,
        event: 'PAYMENT_CONFIRMED',
        payment: { id: gatewayId, value: Number(invRes.body.totalAmount) },
      })
      .expect(201);
    expect(wh1.body.status).toBe('PROCESSED');

    // Duplicate webhook (2nd call) MUST be idempotent
    const wh2 = await request(app.getHttpServer())
      .post('/api/billing/webhooks/asaas')
      .set('asaas-access-token', process.env.ASAAS_WEBHOOK_TOKEN || 'metawarm_asaas_webhook_secret')
      .send({
        id: `evt_${suffix}`,
        event: 'PAYMENT_CONFIRMED',
        payment: { id: gatewayId, value: Number(invRes.body.totalAmount) },
      })
      .expect(201);
    expect(wh2.body.idempotent).toBe(true);
    expect(wh2.body.status).toBe('ALREADY_PROCESSED');

    // Verify Tenant A was automatically reactivated
    const dashA = await request(app.getHttpServer())
      .get('/api/analytics/dashboard')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(dashA.body.financialStatus).toBe('CURRENT');
  });
});
