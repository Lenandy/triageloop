import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadEnvFileIfPresent } from './app-runtime';

async function bootstrap() {
  loadEnvFileIfPresent();
  const app = await NestFactory.create(AppModule);
  await app.listen(process.env.PORT ?? 3000);
}

void bootstrap();
