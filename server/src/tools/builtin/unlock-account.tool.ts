import { z } from 'zod';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const UnlockAccountArgsSchema = z.object({
  userId: z.string().min(1),
  reason: z.string().min(1),
});

type UnlockAccountArgs = z.infer<typeof UnlockAccountArgsSchema>;

interface UnlockAccountData {
  userId: string;
  locked: boolean;
  accountStatus: 'active';
}

export function createUnlockAccountTool(sandbox: SandboxStore): AgentTool {
  return defineTool<UnlockAccountArgs, UnlockAccountData>({
    name: 'unlock_account',
    description:
      'High-risk action: unlock a sandbox user account. Requires explicit human approval.',
    kind: 'write',
    risk: 'high',
    requiresApproval: true,
    modelVisible: true,
    argsSchema: UnlockAccountArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const user = state.users.find((item) => item.userId === args.userId);
      if (!user) {
        throw new Error(`User ${args.userId} not found`);
      }
      if (user.accountStatus === 'disabled') {
        throw new Error(
          `Account ${user.userId} is disabled and cannot be unlocked by this tool`,
        );
      }
      user.locked = false;
      user.accountStatus = 'active';
      await sandbox.write(state);
      return {
        summary: `Account ${user.userId} unlocked (locked=false, accountStatus=active).`,
        data: {
          userId: user.userId,
          locked: false,
          accountStatus: 'active' as const,
        },
      };
    },
  });
}
