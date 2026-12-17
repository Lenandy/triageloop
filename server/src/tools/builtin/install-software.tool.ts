import { z } from 'zod';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const InstallSoftwareArgsSchema = z.object({
  userId: z.string().min(1),
  deviceId: z.string().min(1),
  softwareId: z.string().min(1),
});

type InstallSoftwareArgs = z.infer<typeof InstallSoftwareArgsSchema>;

interface InstallSoftwareData {
  userId: string;
  deviceId: string;
  softwareId: string;
  installed: true;
  alreadyInstalled: boolean;
}

export function createInstallSoftwareTool(sandbox: SandboxStore): AgentTool {
  return defineTool<InstallSoftwareArgs, InstallSoftwareData>({
    name: 'install_software',
    description:
      'High-risk action: install software on a sandbox device owned by the user. Requires explicit human approval.',
    kind: 'write',
    risk: 'high',
    requiresApproval: true,
    modelVisible: true,
    argsSchema: InstallSoftwareArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const device = state.devices.find(
        (item) =>
          item.deviceId === args.deviceId && item.userId === args.userId,
      );
      if (!device) {
        throw new Error(
          `Device ${args.deviceId} not found for user ${args.userId}`,
        );
      }
      const alreadyInstalled = device.installedSoftware.includes(
        args.softwareId,
      );
      if (!alreadyInstalled) {
        device.installedSoftware.push(args.softwareId);
        await sandbox.write(state);
      }
      return {
        summary: alreadyInstalled
          ? `Software ${args.softwareId} is already installed on device ${device.deviceId}.`
          : `Software ${args.softwareId} installed on device ${device.deviceId}.`,
        data: {
          userId: args.userId,
          deviceId: device.deviceId,
          softwareId: args.softwareId,
          installed: true as const,
          alreadyInstalled,
        },
      };
    },
  });
}
