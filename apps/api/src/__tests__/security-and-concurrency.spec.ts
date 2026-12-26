import 'dotenv/config';
import * as crypto from 'crypto';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../app.module';
import { validateProductionEnv } from '../common/env-validator';
import { GlobalExceptionFilter } from '../common/http-exception.filter';

jest.setTimeout(30000);

describe('MetaWarm Security Hardening, RBAC, IDOR, Webhooks & Production Guards', () => {
  let app: INestApplication;
  const suffix = `sec${Date.now().toString().slice(-6)}`;
  let tokenA = '';
  let tokenB = '';
  let invoiceAId = '';

  beforeAll(async () => {
    process.env.RUN_WORKERS_INLINE = 'false';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const regA = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        legalName: `Sec Tenant A ${suffix}`,
        documentType: 'CNPJ',
        documentNumber: `77111222${suffix.slice(-6)}`,
        email: `seca_${suffix}@test.metawarm.local`,
        phone: '+5511999991111',
        responsibleName: 'Sec A',
        password: 'StrongPassword@2026',
        planCode: 'STARTER',
        contractedNumbers: 1,
      })
      .expect(201);
    tokenA = regA.body.accessToken;

    const regB = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        legalName: `Sec Tenant B ${suffix}`,
        documentType: 'CNPJ',
        documentNumber: `88333444${suffix.slice(-6)}`,
        email: `secb_${suffix}@test.metawarm.local`,
        phone: '+5511999992222',
        responsibleName: 'Sec B',
        password: 'StrongPassword@2026',
        planCode: 'STARTER',
        contractedNumbers: 1,
      })
      .expect(201);
    tokenB = regB.body.accessToken;

    const invA = await request(app.getHttpServer())
      .post('/api/billing/invoices/generate')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ method: 'PIX' })
      .expect(201);
    invoiceAId = invA.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('validates fail-fast production environment secrets', () => {
    const keys = [
      'NODE_ENV',
      'DATABASE_URL',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'ENCRYPTION_KEY',
      'CORS_ORIGINS',
    ] as const;
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];

    try {
      process.env.NODE_ENV = 'production';
      process.env.JWT_ACCESS_SECRET = 'dev_access_secret';
      expect(() => validateProductionEnv()).toThrow();

      process.env.DATABASE_URL = 'postgresql://u:p@host:5432/db';
      process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
      process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
      process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
      process.env.CORS_ORIGINS = 'https://app.metawarm.com.br';
      expect(() => validateProductionEnv()).not.toThrow();
    } finally {
      for (const k of keys) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    }
  });

  it('blocks TENANT_OWNER from accessing Admin endpoints (RBAC)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);
    expect(res.body.statusCode).toBe(403);
    expect(res.body.stack).toBeUndefined();
  });

  it('prevents cross-tenant IDOR on sandbox-pay and disables it in production', async () => {
    // Tenant B trying to pay Tenant A's invoice -> 404 (not found in Tenant B scope)
    await request(app.getHttpServer())
      .post(`/api/billing/invoices/${invoiceAId}/sandbox-pay`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // In production, sandbox-pay MUST return 403 Forbidden
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await request(app.getHttpServer())
        .post(`/api/billing/invoices/${invoiceAId}/sandbox-pay`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(403);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('verifies HMAC-SHA256 X-Hub-Signature-256 on Meta WhatsApp webhook', async () => {
    const prevSecret = process.env.META_WHATSAPP_APP_SECRET;
    process.env.META_WHATSAPP_APP_SECRET = 'test_meta_app_secret_key_2026';
    try {
      const payload = { object: 'whatsapp_business_account', entry: [] };
      const raw = JSON.stringify(payload);
      const validSig =
        'sha256=' +
        crypto.createHmac('sha256', process.env.META_WHATSAPP_APP_SECRET).update(raw).digest('hex');

      // Missing signature -> 401
      await request(app.getHttpServer())
        .post('/api/network/webhooks/whatsapp')
        .send(payload)
        .expect(401);

      // Invalid signature -> 401
      await request(app.getHttpServer())
        .post('/api/network/webhooks/whatsapp')
        .set('x-hub-signature-256', 'sha256=invalid000000')
        .send(payload)
        .expect(401);

      // Valid signature -> 201
      const okRes = await request(app.getHttpServer())
        .post('/api/network/webhooks/whatsapp')
        .set('x-hub-signature-256', validSig)
        .send(payload)
        .expect(201);
      expect(okRes.body.received).toBe(true);
    } finally {
      if (prevSecret === undefined) delete process.env.META_WHATSAPP_APP_SECRET;
      else process.env.META_WHATSAPP_APP_SECRET = prevSecret;
    }
  });

  it('enforces phone quota strictly under concurrent requests', async () => {
    const digits = Date.now().toString().slice(-6);
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/phones')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ phoneE164: `+5511931${digits}`, accountName: 'Quota 1', providerType: 'SANDBOX' }),
      request(app.getHttpServer())
        .post('/api/phones')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ phoneE164: `+5511932${digits}`, accountName: 'Quota 2', providerType: 'SANDBOX' }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    // Exactly one succeeds (201), the other is blocked by quota (400) or concurrent lock (409)
    expect(statuses[0]).toBe(201);
    expect([400, 409]).toContain(statuses[1]);
  });
});
