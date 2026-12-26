import type {
  ApprovalRequest,
  JsonObject,
  ToolResult,
} from '../contracts';
import type { ToolPhase } from '../tools';
import type { ActiveRun, VerificationOutcome } from './run-types';

export type InvokeTool = (
  run: ActiveRun,
  name: string,
  args: JsonObject,
  phase: ToolPhase,
  approval?: ApprovalRequest,
  idempotencyKey?: string,
) => Promise<ToolResult>;

interface UserToolData {
  found?: boolean;
  user?: {
    locked?: boolean;
    accountStatus?: string;
    permissions?: string[];
  };
}

interface DeviceToolData {
  found?: boolean;
  device?: {
    installedSoftware?: string[];
  };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function verifyApprovedAction(
  invokeTool: InvokeTool,
  run: ActiveRun,
  toolName: string,
  args: JsonObject,
): Promise<VerificationOutcome> {
  if (toolName === 'unlock_account') {
    const expected: JsonObject = {
      locked: false,
      accountStatus: 'active',
    };
    const result = await invokeTool(
      run,
      'get_user',
      { userId: asString(args.userId) },
      'Verify',
    );
    if (!result.ok) {
      return {
        passed: false,
        verifyTool: 'get_user',
        expected,
        actual: { errorCode: result.errorCode ?? 'TOOL_FAILED' },
        reason: `Verification tool get_user failed: ${result.summary}`,
      };
    }
    const data = (result.data ?? {}) as UserToolData;
    const user = data.user;
    const passed =
      data.found === true &&
      user?.locked === false &&
      user?.accountStatus === 'active';
    return {
      passed,
      verifyTool: 'get_user',
      expected,
      actual: {
        found: data.found === true,
        locked: user?.locked ?? null,
        accountStatus: user?.accountStatus ?? null,
      },
      reason: passed
        ? 'Verified account is unlocked and active'
        : 'Verification failed for unlock_account: expected locked=false and accountStatus=active',
    };
  }

  if (toolName === 'install_software') {
    const softwareId = asString(args.softwareId);
    const expected: JsonObject = {
      installedSoftwareIncludes: softwareId,
    };
    const result = await invokeTool(
      run,
      'get_device',
      {
        userId: asString(args.userId),
        deviceId: asString(args.deviceId),
      },
      'Verify',
    );
    if (!result.ok) {
      return {
        passed: false,
        verifyTool: 'get_device',
        expected,
        actual: { errorCode: result.errorCode ?? 'TOOL_FAILED' },
        reason: `Verification tool get_device failed: ${result.summary}`,
      };
    }
    const data = (result.data ?? {}) as DeviceToolData;
    const installed = data.device?.installedSoftware ?? [];
    const passed = data.found === true && installed.includes(softwareId);
    return {
      passed,
      verifyTool: 'get_device',
      expected,
      actual: {
        found: data.found === true,
        installedSoftware: installed,
      },
      reason: passed
        ? `Verified software ${softwareId} is installed`
        : `Verification failed for install_software: software ${softwareId} not found on device`,
    };
  }

  if (toolName === 'grant_permission') {
    const permission = `${asString(args.system)}:${asString(
      args.permission,
    )}`;
    const expected: JsonObject = { permission };
    const result = await invokeTool(
      run,
      'get_user',
      { userId: asString(args.userId) },
      'Verify',
    );
    if (!result.ok) {
      return {
        passed: false,
        verifyTool: 'get_user',
        expected,
        actual: { errorCode: result.errorCode ?? 'TOOL_FAILED' },
        reason: `Verification tool get_user failed: ${result.summary}`,
      };
    }
    const data = (result.data ?? {}) as UserToolData;
    const permissions = data.user?.permissions ?? [];
    const passed = data.found === true && permissions.includes(permission);
    return {
      passed,
      verifyTool: 'get_user',
      expected,
      actual: {
        found: data.found === true,
        permissions,
      },
      reason: passed
        ? `Verified permission ${permission} is granted`
        : `Verification failed for grant_permission: permission ${permission} not found`,
    };
  }

  return {
    passed: false,
    verifyTool: 'none',
    expected: {},
    actual: {},
    reason: `No verification strategy for tool ${toolName}`,
  };
}
