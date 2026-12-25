import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import {
  TICKET_RUNTIME_SERVICE,
  resolveTenantRuntime,
  type TicketRuntimeOperations,
} from '../runtime';
import { getRequestTenantId, type RequestWithAuth } from './auth.guard';

@Injectable()
export class TenantRuntimeResolver {
  constructor(
    @Inject(TICKET_RUNTIME_SERVICE)
    private readonly runtime: TicketRuntimeOperations,
  ) {}

  forRequest(req: Request): Promise<TicketRuntimeOperations> {
    return resolveTenantRuntime(
      this.runtime,
      getRequestTenantId(req as RequestWithAuth),
    );
  }
}
