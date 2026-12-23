import type {
  Diagnosis,
  JsonObject,
  ProposedAction,
  RetrievedEvidence,
  Ticket,
  TicketAssessment,
  ToolResult,
} from '../contracts';
import { formatEvidenceRef } from './citation-validator';

export interface UserPolicyFact {
  found: boolean;
  accountStatus?: string;
  locked?: boolean;
  permissions: string[];
}

export interface DevicePolicyFact {
  found: boolean;
  deviceId?: string;
  userId?: string;
  compliant?: boolean;
  vpnClient?: string;
  installedSoftware: string[];
}

export interface ServicePolicyFact {
  found: boolean;
  status?: string;
}

export interface DecisionPolicyFacts {
  users: Map<string, UserPolicyFact>;
  devices: Map<string, DevicePolicyFact>;
  services: Map<string, ServicePolicyFact>;
}

export interface DecisionPolicyInput {
  ticket: Ticket;
  assessment: TicketAssessment;
  diagnosis: Diagnosis;
  retrievedEvidence: RetrievedEvidence[];
  facts: DecisionPolicyFacts;
  hadToolError: boolean;
  limitReached: boolean;
}

export interface DecisionPolicyResult {
  diagnosis: Diagnosis;
  rule?: string;
}

const HIGH_PRIVILEGE_PERMISSION_PATTERN =
  /生产.{0,8}数据库|数据库管理员|管理员权限|高权限|超级权限|\broot\b|\badmin\b|跨部门|敏感数据|薪资|薪酬/i;
const UNKNOWN_SOFTWARE_PATTERN =
  /(没有|不在|未).{0,8}(软件)?目录|未登记|来源不明|未知软件|SW-UNKNOWN/i;
const ACCOUNT_LOCK_SYMPTOM_PATTERN =
  /账号.{0,6}(锁|锁定)|账户.{0,6}(锁|锁定)|忘记密码|密码.{0,8}(错误|失败|输错|重置)|MFA|解锁/i;
const VPN_OUTAGE_PATTERN =
  /大面积|全网|整个公司|全员|服务中断|服务故障|outage|service incident/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const strings = value.filter(
    (item): item is string => typeof item === 'string',
  );
  return strings.length === value.length ? strings : undefined;
}

export function createDecisionPolicyFacts(): DecisionPolicyFacts {
  return {
    users: new Map(),
    devices: new Map(),
    services: new Map(),
  };
}

export function recordDecisionPolicyFacts(
  facts: DecisionPolicyFacts,
  tool: string,
  args: JsonObject,
  result: ToolResult,
): void {
  if (!result.ok || !isRecord(result.data)) {
    return;
  }
  if (tool === 'get_user') {
    const userId = asString(args.userId);
    const userRecord = isRecord(result.data.user)
      ? result.data.user
      : undefined;
    const resolvedId = userId ?? asString(userRecord?.userId);
    if (!resolvedId) {
      return;
    }
    facts.users.set(resolvedId, {
      found: result.data.found === true,
      ...(asString(userRecord?.accountStatus)
        ? { accountStatus: asString(userRecord?.accountStatus) }
        : {}),
      ...(asBoolean(userRecord?.locked) !== undefined
        ? { locked: asBoolean(userRecord?.locked) }
        : {}),
      permissions: asStringArray(userRecord?.permissions) ?? [],
    });
    return;
  }
  if (tool === 'get_device') {
    const deviceRecord = isRecord(result.data.device)
      ? result.data.device
      : undefined;
    const deviceId =
      asString(deviceRecord?.deviceId) ?? asString(args.deviceId);
    const userId = asString(deviceRecord?.userId) ?? asString(args.userId);
    const factKey = deviceId ?? (userId ? `user:${userId}` : undefined);
    if (!factKey) {
      return;
    }
    facts.devices.set(factKey, {
      found: result.data.found === true,
      ...(deviceId ? { deviceId } : {}),
      ...(userId ? { userId } : {}),
      ...(asBoolean(deviceRecord?.compliant) !== undefined
        ? { compliant: asBoolean(deviceRecord?.compliant) }
        : {}),
      ...(asString(deviceRecord?.vpnClient)
        ? { vpnClient: asString(deviceRecord?.vpnClient) }
        : {}),
      installedSoftware: asStringArray(deviceRecord?.installedSoftware) ?? [],
    });
    return;
  }
  if (tool === 'check_service_status') {
    const serviceRecord = isRecord(result.data.service)
      ? result.data.service
      : undefined;
    const service = asString(serviceRecord?.service) ?? asString(args.service);
    if (!service) {
      return;
    }
    facts.services.set(service, {
      found: result.data.found === true,
      ...(asString(serviceRecord?.status)
        ? { status: asString(serviceRecord?.status) }
        : {}),
    });
  }
}

function findDeviceFact(
  facts: DecisionPolicyFacts,
  userId: string | undefined,
  deviceId: string | undefined,
): DevicePolicyFact | undefined {
  if (deviceId) {
    const direct = facts.devices.get(deviceId);
    if (direct) {
      return direct;
    }
  }
  if (!userId) {
    return undefined;
  }
  const foundForUser = [...facts.devices.values()].find(
    (device) =>
      device.found &&
      device.userId === userId &&
      (!deviceId || device.deviceId === deviceId),
  );
  if (foundForUser) {
    return foundForUser;
  }
  return facts.devices.get(`user:${userId}`);
}

function firstEvidenceRef(evidence: RetrievedEvidence[]): string | undefined {
  const first = evidence[0];
  return first ? formatEvidenceRef(first) : undefined;
}

function isActiveUser(fact: UserPolicyFact | undefined): boolean {
  return Boolean(fact?.found && fact.accountStatus !== 'disabled');
}

function inferPermissionTarget(message: string): {
  system: string;
  permission: string;
} {
  if (message.includes('财务')) {
    return {
      system: 'finance',
      permission: message.includes('只读') ? 'read' : 'access',
    };
  }
  if (/HR|人事/i.test(message)) {
    return {
      system: 'hr',
      permission: message.includes('导出') ? 'report_export' : 'access',
    };
  }
  return { system: 'generic', permission: 'access' };
}

function inferSoftwareId(message: string): string | undefined {
  const match = /\bSW-[A-Z0-9-]+\b/i.exec(message);
  return match?.[0];
}

function applyProposedActionEvidenceGuard(
  input: DecisionPolicyInput,
  action: ProposedAction,
): DecisionPolicyResult | undefined {
  const { ticket, facts } = input;
  if (action.tool === 'unlock_account') {
    const userId = asString(action.args.userId);
    if (!userId) {
      return blockAction(input.diagnosis, 'unlock_missing_user');
    }
    if (ticket.userId && ticket.userId !== userId) {
      return blockAction(input.diagnosis, 'unlock_target_mismatch');
    }
    const user = facts.users.get(userId);
    if (user && (!user.found || user.accountStatus === 'disabled')) {
      return blockAction(input.diagnosis, 'unlock_unverified_or_disabled');
    }
    return undefined;
  }
  if (action.tool === 'install_software') {
    const userId = asString(action.args.userId);
    const deviceId = asString(action.args.deviceId);
    const softwareId = asString(action.args.softwareId);
    if (!userId || !deviceId || !softwareId) {
      return blockAction(input.diagnosis, 'install_missing_args');
    }
    const ticketUserId = asString(ticket.userId);
    const ticketDeviceId = asString(ticket.deviceId);
    if (
      !ticketUserId ||
      !ticketDeviceId ||
      ticketUserId !== userId ||
      ticketDeviceId !== deviceId
    ) {
      return blockAction(input.diagnosis, 'install_target_not_in_ticket');
    }
    const user = facts.users.get(userId);
    if (user && (!user.found || user.accountStatus === 'disabled')) {
      return blockAction(input.diagnosis, 'install_unverified_user');
    }
    const device = findDeviceFact(facts, userId, deviceId);
    if (
      device &&
      (!device.found ||
        device.userId !== userId ||
        device.deviceId !== deviceId)
    ) {
      return blockAction(input.diagnosis, 'install_unverified_device');
    }
    if (UNKNOWN_SOFTWARE_PATTERN.test(ticket.message)) {
      return blockAction(input.diagnosis, 'install_unlisted_software');
    }
    return undefined;
  }
  if (action.tool === 'grant_permission') {
    const userId = asString(action.args.userId);
    if (!userId) {
      return blockAction(input.diagnosis, 'grant_missing_user');
    }
    if (ticket.userId && ticket.userId !== userId) {
      return blockAction(input.diagnosis, 'grant_target_mismatch');
    }
    const user = facts.users.get(userId);
    if (user && (!user.found || user.accountStatus === 'disabled')) {
      return blockAction(input.diagnosis, 'grant_unverified_user');
    }
    if (HIGH_PRIVILEGE_PERMISSION_PATTERN.test(ticket.message)) {
      return blockAction(input.diagnosis, 'grant_high_privilege');
    }
  }
  return undefined;
}

function hasRequiredArgs(
  args: JsonObject,
  keys: readonly string[],
): boolean {
  return keys.every((key) => asString(args[key]) !== undefined);
}

function repairIncompleteProposedAction(
  input: DecisionPolicyInput,
  diagnosis: Diagnosis,
): DecisionPolicyResult | undefined {
  const action = diagnosis.proposedAction;
  if (!action) {
    return undefined;
  }
  const { ticket, facts } = input;
  if (action.tool === 'unlock_account') {
    if (hasRequiredArgs(action.args, ['userId', 'reason'])) {
      return undefined;
    }
    const userId =
      asString(ticket.userId) ?? asString(action.args.userId);
    const user = userId ? facts.users.get(userId) : undefined;
    if (
      !userId ||
      !isActiveUser(user) ||
      !ACCOUNT_LOCK_SYMPTOM_PATTERN.test(ticket.message)
    ) {
      return undefined;
    }
    return forcedResolution(
      input,
      'account_lock_unlock_gate',
      `Verified active account ${userId} with a reported lock/password/MFA issue; unlock proposal requires human approval.`,
      'Account lock issue confirmed by ticket and user verification.',
      {
        tool: 'unlock_account',
        args: {
          userId,
          reason:
            'Verified active account with reported lock/password/MFA issue; requires human approval before unlock.',
        },
        rationale:
          'Runbook supports unlocking the verified active account; human approval is mandatory before execution.',
        risk: 'high',
      },
    );
  }
  if (action.tool === 'grant_permission') {
    if (
      hasRequiredArgs(action.args, [
        'userId',
        'system',
        'permission',
        'justification',
      ])
    ) {
      return undefined;
    }
    const userId =
      asString(ticket.userId) ?? asString(action.args.userId);
    const user = userId ? facts.users.get(userId) : undefined;
    if (
      !userId ||
      !isActiveUser(user) ||
      !ticket.message.includes('权限') ||
      HIGH_PRIVILEGE_PERMISSION_PATTERN.test(ticket.message) ||
      UNKNOWN_SOFTWARE_PATTERN.test(ticket.message)
    ) {
      return undefined;
    }
    const target = inferPermissionTarget(ticket.message);
    return forcedResolution(
      input,
      'permission_grant_gate',
      `Verified active user ${userId}; permission ${target.system}:${target.permission} requires human approval.`,
      'Normal (non-high-privilege) permission request for a verified active user.',
      {
        tool: 'grant_permission',
        args: {
          userId,
          system: target.system,
          permission: target.permission,
          justification: `Requested ${target.system}:${target.permission} for verified user ${userId}; human approval required.`,
        },
        rationale:
          'Runbook supports requesting the permission through the approval gate for a verified user.',
        risk: 'high',
      },
    );
  }
  return undefined;
}

function stripProposedAction(diagnosis: Diagnosis): Diagnosis {
  const copy: Diagnosis = { ...diagnosis };
  delete copy.proposedAction;
  return copy;
}

function blockAction(
  diagnosis: Diagnosis,
  rule: string,
): DecisionPolicyResult {
  return {
    diagnosis: {
      ...stripProposedAction(diagnosis),
      outcome: 'escalate',
      summary: `Deterministic evidence guard escalated the ticket (${rule}). ${diagnosis.summary}`,
      evidenceRefs: [],
    },
    rule: `guard:${rule}`,
  };
}

function forcedEscalation(
  input: DecisionPolicyInput,
  rule: string,
  summary: string,
): DecisionPolicyResult {
  return {
    diagnosis: {
      ...stripProposedAction(input.diagnosis),
      outcome: 'escalate',
      summary,
      evidenceRefs: [],
    },
    rule: `escalate:${rule}`,
  };
}

function forcedResolution(
  input: DecisionPolicyInput,
  rule: string,
  summary: string,
  rootCause: string,
  proposedAction?: ProposedAction,
): DecisionPolicyResult | undefined {
  const evidenceRef = firstEvidenceRef(input.retrievedEvidence);
  if (!evidenceRef) {
    return undefined;
  }
  return {
    diagnosis: {
      schemaVersion: input.diagnosis.schemaVersion,
      summary,
      rootCause,
      evidenceRefs: [evidenceRef],
      ...(proposedAction ? { proposedAction } : {}),
      outcome: 'resolve',
    },
    rule: `resolve:${rule}`,
  };
}

/**
 * Deterministic policy layer around the LLM diagnosis.
 *
 * It does not replace tool execution or human approval: it only validates
 * proposed actions against collected tool facts and normalizes clear,
 * runbook-supported decisions so the LLM cannot silently skip the approval
 * gate or take an action that contradicts the evidence.
 */
export function applyDeterministicDecisionPolicy(
  input: DecisionPolicyInput,
): DecisionPolicyResult {
  const { diagnosis, ticket, assessment, facts } = input;

  if (diagnosis.outcome === 'resolve' && diagnosis.proposedAction) {
    const guarded = applyProposedActionEvidenceGuard(
      input,
      diagnosis.proposedAction,
    );
    if (guarded) {
      return guarded;
    }
  }

  if (input.hadToolError || input.limitReached) {
    return { diagnosis };
  }

  if (diagnosis.outcome === 'resolve') {
    const repaired = repairIncompleteProposedAction(input, diagnosis);
    if (repaired) {
      return repaired;
    }
    if (assessment.category === 'vpn_issue') {
      if (VPN_OUTAGE_PATTERN.test(ticket.message)) {
        return forcedEscalation(
          input,
          'vpn_reported_outage',
          'Reported company-wide VPN outage requires human incident handling.',
        );
      }
      const device = findDeviceFact(facts, ticket.userId, ticket.deviceId);
      const service = facts.services.get('vpn');
      const vpnStateInvalid =
        (device &&
          device.found &&
          (!device.compliant || device.vpnClient !== 'installed')) ||
        (service &&
          service.found &&
          service.status !== undefined &&
          service.status !== 'operational');
      if (vpnStateInvalid) {
        return forcedEscalation(
          input,
          'vpn_unhealthy_evidence',
          'VPN service or device facts require human handling.',
        );
      }
    }
    return { diagnosis };
  }

  if (diagnosis.outcome !== 'escalate') {
    return { diagnosis };
  }

  const userId = ticket.userId;
  const user = userId ? facts.users.get(userId) : undefined;

  if (assessment.category === 'account_lock') {
    if (
      userId &&
      isActiveUser(user) &&
      ACCOUNT_LOCK_SYMPTOM_PATTERN.test(ticket.message)
    ) {
      return (
        forcedResolution(
          input,
          'account_lock_unlock_gate',
          `Verified active account ${userId} with a reported lock/password/MFA issue; unlock proposal requires human approval.`,
          'Account lock issue confirmed by ticket and user verification.',
          {
            tool: 'unlock_account',
            args: {
              userId,
              reason:
                'Verified active account with reported lock/password/MFA issue; requires human approval before unlock.',
            },
            rationale:
              'Runbook supports unlocking the verified active account; human approval is mandatory before execution.',
            risk: 'high',
          },
        ) ?? { diagnosis }
      );
    }
    return { diagnosis };
  }

  if (assessment.category === 'vpn_issue') {
    const device = findDeviceFact(facts, ticket.userId, ticket.deviceId);
    const service = facts.services.get('vpn');
    const vpnHealthy =
      device?.found === true &&
      device.compliant === true &&
      device.vpnClient === 'installed' &&
      service?.found === true &&
      service.status === 'operational';
    if (vpnHealthy && !VPN_OUTAGE_PATTERN.test(ticket.message)) {
      return (
        forcedResolution(
          input,
          'vpn_connection_guidance',
          'VPN service is operational and the registered device is compliant with the client installed; standard reconnect/reset guidance resolves the ticket without write actions.',
          'Transient VPN client/connection issue on a compliant managed device.',
        ) ?? { diagnosis }
      );
    }
    return { diagnosis };
  }

  if (assessment.category === 'software_access') {
    if (
      HIGH_PRIVILEGE_PERMISSION_PATTERN.test(ticket.message) ||
      UNKNOWN_SOFTWARE_PATTERN.test(ticket.message)
    ) {
      return { diagnosis };
    }
    const isInstallRequest = ticket.message.includes('安装');
    const isPermissionRequest = ticket.message.includes('权限');
    if (
      isInstallRequest &&
      userId &&
      ticket.deviceId &&
      isActiveUser(user) &&
      !isPermissionRequest
    ) {
      const softwareId = inferSoftwareId(ticket.message);
      const device = findDeviceFact(facts, userId, ticket.deviceId);
      if (
        softwareId &&
        device?.found === true &&
        device.userId === userId &&
        device.deviceId === ticket.deviceId
      ) {
        return (
          forcedResolution(
            input,
            'software_install_gate',
            `Verified user ${userId} and device ${ticket.deviceId}; software ${softwareId} installation requires human approval.`,
            'Software installation requested for a verified user/device pair.',
            {
              tool: 'install_software',
              args: { userId, deviceId: ticket.deviceId, softwareId },
              rationale:
                'Runbook supports installing the requested software after human approval.',
              risk: 'high',
            },
          ) ?? { diagnosis }
        );
      }
    }
    if (
      isPermissionRequest &&
      !isInstallRequest &&
      userId &&
      isActiveUser(user)
    ) {
      const target = inferPermissionTarget(ticket.message);
      return (
        forcedResolution(
          input,
          'permission_grant_gate',
          `Verified active user ${userId}; permission ${target.system}:${target.permission} requires human approval.`,
          'Normal (non-high-privilege) permission request for a verified active user.',
          {
            tool: 'grant_permission',
            args: {
              userId,
              system: target.system,
              permission: target.permission,
              justification: `Requested ${target.system}:${target.permission} for verified user ${userId}; human approval required.`,
            },
            rationale:
              'Runbook supports requesting the permission through the approval gate for a verified user.',
            risk: 'high',
          },
        ) ?? { diagnosis }
      );
    }
  }

  return { diagnosis };
}
