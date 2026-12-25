import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import {
  AdminController,
  ApiExceptionFilter,
  ApprovalsController,
  AuthController,
  AuthGuard,
  EvaluationsController,
  KnowledgeController,
  OidcController,
  OverviewController,
  RunsController,
  SystemController,
  TenantsController,
  TicketsController,
  TenantRuntimeResolver,
} from '../api';
import { AuthModule } from './auth.module';
import { InsightsModule } from './insights.module';
import { RuntimeModule } from './runtime.module';
import { SecurityModule } from './security.module';
import { TenantModule } from './tenant.module';

@Module({
  imports: [
    SecurityModule,
    AuthModule,
    RuntimeModule,
    TenantModule,
    InsightsModule,
  ],
  controllers: [
    AuthController,
    OidcController,
    TicketsController,
    ApprovalsController,
    RunsController,
    TenantsController,
    OverviewController,
    EvaluationsController,
    KnowledgeController,
    SystemController,
    AdminController,
  ],
  providers: [
    AuthGuard,
    TenantRuntimeResolver,
    {
      provide: APP_FILTER,
      useClass: ApiExceptionFilter,
    },
  ],
})
export class ApiModule {}
