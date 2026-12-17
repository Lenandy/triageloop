import { z } from 'zod';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const GrantPermissionArgsSchema = z.object({
  userId: z.string().min(1),
  system: z.string().min(1),
  permission: z.string().min(1),
  justification: z.string().min(1),
});

type GrantPermissionArgs = z.infer<typeof GrantPermissionArgsSchema>;

interface GrantPermissionData {
  userId: string;
  permission: string;
  granted: true;
  alreadyGranted: boolean;
}

export function createGrantPermissionTool(sandbox: SandboxStore): AgentTool {
  return defineTool<GrantPermissionArgs, GrantPermissionData>({
    name: 'grant_permission',
    description:
      'High-risk action: grant a system permission to a sandbox user. Requires explicit human approval.',
    kind: 'write',
    risk: 'high',
    requiresApproval: true,
    modelVisible: true,
    argsSchema: GrantPermissionArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const user = state.users.find((item) => item.userId === args.userId);
      if (!user) {
        throw new Error(`User ${args.userId} not found`);
      }
      const permissionKey = `${args.system}:${args.permission}`;
      const alreadyGranted = user.permissions.includes(permissionKey);
      if (!alreadyGranted) {
        user.permissions.push(permissionKey);
        await sandbox.write(state);
      }
      return {
        summary: alreadyGranted
          ? `Permission ${permissionKey} is already granted to user ${user.userId}.`
          : `Permission ${permissionKey} granted to user ${user.userId}.`,
        data: {
          userId: user.userId,
          permission: permissionKey,
          granted: true as const,
          alreadyGranted,
        },
      };
    },
  });
}
