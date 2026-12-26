import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { validateProductionEnv } from './common/env-validator';
import { GlobalExceptionFilter } from './common/http-exception.filter';

async function bootstrap() {
  validateProductionEnv();

  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.enableShutdownHooks();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.enableCors({
    origin: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:8080')
      .split(',')
      .map((s) => s.trim()),
    credentials: true,
  });

  app.setGlobalPrefix('api');
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  // Disable Swagger in production unless explicitly enabled via ENABLE_SWAGGER=true
  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('MetaWarm SaaS API')
      .setDescription(
        'API multiempresa de gerenciamento, conectividade, monitoramento, rede compartilhada autorizada e cobrança de números WhatsApp.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number(process.env.API_PORT || 3000);
  await app.listen(port);
  console.log(`[MetaWarm API] Running on http://localhost:${port}/api (${process.env.NODE_ENV || 'development'})`);
}

bootstrap();
