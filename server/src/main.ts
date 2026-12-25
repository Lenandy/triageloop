import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadEnvFileIfPresent } from './composition/app-runtime';
import {
  AUDIT_LOG,
  AuditLog,
  SECURITY_CONFIG,
  configureHttpSecurity,
  type SecurityConfig,
} from './security';

async function bootstrap() {
  loadEnvFileIfPresent();
  const app = await NestFactory.create(AppModule);
  configureHttpSecurity(
    app,
    app.get<SecurityConfig>(SECURITY_CONFIG),
    app.get<AuditLog>(AUDIT_LOG),
  );
  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();
