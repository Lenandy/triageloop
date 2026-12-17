import { z } from 'zod';
import type { SandboxDevice } from '../../contracts';
import { defineTool, type AgentTool } from '../agent-tool';
import type { SandboxStore } from '../sandbox-store';

const GetDeviceArgsSchema = z
  .object({
    deviceId: z.string().min(1).optional(),
    userId: z.string().min(1).optional(),
  })
  .refine((args) => Boolean(args.deviceId || args.userId), {
    message: 'Either deviceId or userId is required',
  });

type GetDeviceArgs = z.infer<typeof GetDeviceArgsSchema>;

interface GetDeviceData {
  found: boolean;
  device?: SandboxDevice;
}

export function createGetDeviceTool(sandbox: SandboxStore): AgentTool {
  return defineTool<GetDeviceArgs, GetDeviceData>({
    name: 'get_device',
    description:
      'Query a sandbox device by deviceId or userId, including compliance, VPN client and installed software.',
    kind: 'read',
    risk: 'low',
    requiresApproval: false,
    modelVisible: true,
    argsSchema: GetDeviceArgsSchema,
    async execute(args) {
      const state = await sandbox.read();
      const device = state.devices.find(
        (item) =>
          (!args.deviceId || item.deviceId === args.deviceId) &&
          (!args.userId || item.userId === args.userId),
      );
      if (!device) {
        return {
          summary: `Device not found for ${
            args.deviceId ? `deviceId=${args.deviceId}` : `userId=${args.userId}`
          }.`,
          data: { found: false },
        };
      }
      return {
        summary: `Device ${device.deviceId} (user ${device.userId}, ${device.platform}): compliant=${device.compliant}, vpnClient=${device.vpnClient}, installedSoftware=[${device.installedSoftware.join(', ')}]`,
        data: { found: true, device },
      };
    },
  });
}
