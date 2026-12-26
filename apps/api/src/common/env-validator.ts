import { Logger } from '@nestjs/common';

const INSECURE_DEFAULTS = new Set([
  'dev_access_secret',
  'replace_with_64_char_random_hex_access_secret',
  'replace_with_64_char_random_hex_refresh_secret',
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'metawarm_asaas_webhook_secret',
  'metawarm_webhook_verify',
  'ChangeMe@2026!',
]);

/**
 * Fail-fast environment validation for production deployments.
 * Prevents the application from booting with default or missing cryptographic secrets.
 */
export function validateProductionEnv(): void {
  const logger = new Logger('EnvValidator');
  if (process.env.NODE_ENV !== 'production') {
    return;
  }

  const errors: string[] = [];
  const requiredSecrets = [
    'DATABASE_URL',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'ENCRYPTION_KEY',
    'CORS_ORIGINS',
  ];

  for (const key of requiredSecrets) {
    const val = process.env[key]?.trim();
    if (!val) {
      errors.push(`Variável obrigatória ausente em produção: ${key}`);
      continue;
    }
    if (INSECURE_DEFAULTS.has(val)) {
      errors.push(`Variável ${key} está usando um valor padrão inseguro em produção.`);
    }
    if (
      (key === 'JWT_ACCESS_SECRET' || key === 'JWT_REFRESH_SECRET' || key === 'ENCRYPTION_KEY') &&
      val.length < 32
    ) {
      errors.push(`Variável ${key} deve possuir pelo menos 32 caracteres em produção.`);
    }
  }

  if (process.env.CORS_ORIGINS?.includes('*')) {
    errors.push('CORS_ORIGINS não pode conter wildcard (*) em produção.');
  }

  if (errors.length > 0) {
    for (const err of errors) {
      logger.error(err);
    }
    throw new Error(`Falha na validação de ambiente de produção (${errors.length} erro(s)).`);
  }

  logger.log('Validação de variáveis críticas de produção aprovada.');
}
