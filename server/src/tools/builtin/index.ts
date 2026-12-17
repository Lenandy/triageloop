import type { AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';
import type { TicketStore } from '../../tickets';
import { createGetUserTool } from './get-user.tool';
import { createGetDeviceTool } from './get-device.tool';
import { createGetTicketHistoryTool } from './get-ticket-history.tool';
import { createCheckServiceStatusTool } from './check-service-status.tool';
import { createUnlockAccountTool } from './unlock-account.tool';
import { createInstallSoftwareTool } from './install-software.tool';
import { createGrantPermissionTool } from './grant-permission.tool';
import { createUpdateTicketTool } from './update-ticket.tool';
import { createEscalateTool } from './escalate.tool';

export interface BuiltinToolDependencies {
  sandbox: SandboxStore;
  tickets: TicketStore;
}

export function createBuiltinTools(deps: BuiltinToolDependencies): AgentTool[] {
  return [
    createGetUserTool(deps.sandbox),
    createGetDeviceTool(deps.sandbox),
    createGetTicketHistoryTool(deps.sandbox),
    createCheckServiceStatusTool(deps.sandbox),
    createUnlockAccountTool(deps.sandbox),
    createInstallSoftwareTool(deps.sandbox),
    createGrantPermissionTool(deps.sandbox),
    createUpdateTicketTool(deps.tickets),
    createEscalateTool(deps.tickets),
  ];
}
