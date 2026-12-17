import { z } from 'zod';
import type { SandboxUser } from '../../contracts';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const GetUserArgsSchema = z.object({
  userId: z.string().min(1),
});

type GetUserArgs = z.infer<typeof GetUserArgsSchema>;

interface GetUserData {
  found: boolean;
  user?: SandboxUser;
}

export function createGetUserTool(sandbox: SandboxStore): AgentTool {
  return defineTool<GetUserArgs, GetUserData>({
    name: 'get_user',
    description:
      'Query a sandbox user account, lock state, department and permission summary.',
    kind: 'read',
    risk: 'low',
    requiresApproval: false,
    modelVisible: true,
    argsSchema: GetUserArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const user = state.users.find((item) => item.userId === args.userId);
      if (!user) {
        return {
          summary: `User ${args.userId} not found.`,
          data: { found: false },
        };
      }
      return {
        summary: `User ${user.userId} (${user.displayName}, ${user.department}): accountStatus=${user.accountStatus}, locked=${user.locked}, permissions=[${user.permissions.join(', ')}]`,
        data: { found: true, user },
      };
    },
  });
}
