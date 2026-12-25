import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ApiModule } from './modules/api.module';
import { AuthModule } from './modules/auth.module';
import { InsightsModule } from './modules/insights.module';
import { RuntimeModule } from './modules/runtime.module';
import { SecurityModule } from './modules/security.module';
import { TenantModule } from './modules/tenant.module';

@Module({
  imports: [
    SecurityModule,
    AuthModule,
    RuntimeModule,
    TenantModule,
    InsightsModule,
    ApiModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
