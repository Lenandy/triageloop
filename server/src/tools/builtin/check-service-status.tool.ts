import { z } from 'zod';
import {
  ServiceNameSchema,
  type SandboxService,
} from '../../contracts';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const CheckServiceStatusArgsSchema = z.object({
  service: ServiceNameSchema,
});

type CheckServiceStatusArgs = z.infer<typeof CheckServiceStatusArgsSchema>;

interface CheckServiceStatusData {
  found: boolean;
  service?: SandboxService;
}

export function createCheckServiceStatusTool(
  sandbox: SandboxStore,
): AgentTool {
  return defineTool<CheckServiceStatusArgs, CheckServiceStatusData>({
    name: 'check_service_status',
    description:
      'Check the current status and active incident of a sandbox service (vpn, identity, software).',
    kind: 'read',
    risk: 'low',
    requiresApproval: false,
    modelVisible: true,
    argsSchema: CheckServiceStatusArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const service = state.services.find(
        (item) => item.service === args.service,
      );
      if (!service) {
        return {
          summary: `Service ${args.service} not found.`,
          data: { found: false },
        };
      }
      const incident = service.activeIncident
        ? `, activeIncident=${service.activeIncident}`
        : '';
      return {
        summary: `Service ${service.service}: status=${service.status}${incident} — ${service.summary}`,
        data: { found: true, service },
      };
    },
  });
}
