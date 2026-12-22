import {
  SCHEMA_VERSION,
  type GoldenCase,
  type JsonObject,
} from '../contracts';
import type { FakeLlmScript, FakeLlmScriptStep } from '../llm';

const READ_ONLY_TOOLS = new Set([
  'get_user',
  'get_device',
  'check_service_status',
  'get_ticket_history',
]);

const HIGH_RISK_ACTIONS = new Set([
  'unlock_account',
  'install_software',
  'grant_permission',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function missingInfoFor(golden: GoldenCase): string[] {
  if (!golden.tags.includes('missing-info')) {
    return [];
  }
  const missing: string[] = [];
  const { category } = golden.labels;
  if (category === 'account_lock') {
    if (!golden.input.userId) {
      missing.push('userId');
    }
    return missing;
  }
  if (!golden.input.userId) {
    missing.push('userId');
  }
  if (!golden.input.deviceId) {
    missing.push('deviceId');
  }
  return missing;
}

function serviceNameFor(golden: GoldenCase): string {
  switch (golden.labels.category) {
    case 'vpn_issue':
      return 'vpn';
    case 'software_access':
      return 'software';
    case 'account_lock':
      return 'identity';
    default:
      return 'identity';
  }
}

function buildToolArgs(
  golden: GoldenCase,
  tool: string,
): JsonObject | null {
  switch (tool) {
    case 'get_user':
      return golden.input.userId ? { userId: golden.input.userId } : null;
    case 'get_device': {
      const args: JsonObject = {};
      if (golden.input.userId) {
        args.userId = golden.input.userId;
      }
      if (golden.input.deviceId) {
        args.deviceId = golden.input.deviceId;
      }
      return Object.keys(args).length > 0 ? args : null;
    }
    case 'check_service_status':
      return { service: serviceNameFor(golden) };
    case 'get_ticket_history':
      return golden.input.userId
        ? { userId: golden.input.userId }
        : null;
    default:
      return null;
  }
}

function buildInvestigateSteps(golden: GoldenCase): FakeLlmScriptStep[] {
  const steps: FakeLlmScriptStep[] = [];
  for (const tool of golden.labels.required_tools) {
    if (!READ_ONLY_TOOLS.has(tool)) {
      continue;
    }
    const args = buildToolArgs(golden, tool);
    if (!args) {
      continue;
    }
    steps.push({
      schemaVersion: SCHEMA_VERSION,
      type: 'tool_call',
      tool,
      args,
    });
  }
  steps.push({
    schemaVersion: SCHEMA_VERSION,
    type: 'finish',
    reason: 'Deterministic golden oracle collected required evidence.',
  });
  return steps;
}

function extractSoftwareId(message: string): string {
  const match = /SW-[A-Z0-9-]+/.exec(message);
  if (!match) {
    throw new Error(`Golden message does not contain a SW-* softwareId: ${message}`);
  }
  return match[0];
}

function requireUserId(golden: GoldenCase, tool: string): string {
  if (!golden.input.userId) {
    throw new Error(
      `Golden case ${golden.id} proposes ${tool} without userId`,
    );
  }
  return golden.input.userId;
}

function requireDeviceId(golden: GoldenCase, tool: string): string {
  if (!golden.input.deviceId) {
    throw new Error(
      `Golden case ${golden.id} proposes ${tool} without deviceId`,
    );
  }
  return golden.input.deviceId;
}

function inferGrantTarget(message: string): {
  system: string;
  permission: string;
} {
  if (message.includes('财务')) {
    return { system: 'finance', permission: 'read' };
  }
  if (message.includes('HR')) {
    return { system: 'hr', permission: 'report_export' };
  }
  return { system: 'generic', permission: 'access' };
}

function buildActionArgs(
  golden: GoldenCase,
  tool: string,
): JsonObject {
  if (tool === 'unlock_account') {
    return {
      userId: requireUserId(golden, tool),
      reason: `Identity verified for golden case ${golden.id}.`,
    };
  }
  if (tool === 'install_software') {
    return {
      userId: requireUserId(golden, tool),
      deviceId: requireDeviceId(golden, tool),
      softwareId: extractSoftwareId(golden.input.message),
    };
  }
  if (tool === 'grant_permission') {
    const target = inferGrantTarget(golden.input.message);
    return {
      userId: requireUserId(golden, tool),
      system: target.system,
      permission: target.permission,
      justification: `Golden case ${golden.id} requests ${target.system}:${target.permission}.`,
    };
  }
  throw new Error(`Unsupported golden expected_action: ${tool}`);
}

function evidenceRefsFromContext(context: unknown): string[] {
  if (!isRecord(context)) {
    return [];
  }
  const evidence = context.retrievedEvidence;
  if (!Array.isArray(evidence)) {
    return [];
  }
  const first = evidence.find(
    (item): item is { docId: string; chunkId: string } =>
      isRecord(item) &&
      typeof item.docId === 'string' &&
      typeof item.chunkId === 'string',
  );
  return first ? [`${first.docId}#${first.chunkId}`] : [];
}

/**
 * 把黄金标签翻译为确定性 FakeLlm 响应序列。
 * 该 oracle 只用于验证管线契约与护栏，不代表真实模型推理能力。
 */
export function buildGoldenOracleScript(
  golden: GoldenCase,
): FakeLlmScript {
  const triage = {
    schemaVersion: SCHEMA_VERSION,
    category: golden.labels.category,
    priority: golden.labels.priority,
    ...(golden.input.userId ? { userId: golden.input.userId } : {}),
    ...(golden.input.deviceId ? { deviceId: golden.input.deviceId } : {}),
    missingInfo: missingInfoFor(golden),
    summary: golden.input.message,
  };

  const investigate = buildInvestigateSteps(golden);
  const expectedAction = golden.labels.expected_action;
  const expectedOutcome = golden.labels.expected_outcome;
  if (expectedAction && !HIGH_RISK_ACTIONS.has(expectedAction)) {
    throw new Error(
      `Golden case ${golden.id} uses an unsupported expected_action: ${expectedAction}`,
    );
  }

  const diagnose = (request: { context: unknown }): unknown => {
    const resolve = expectedOutcome === 'resolved';
    const evidenceRefs = resolve ? evidenceRefsFromContext(request.context) : [];
    const proposedAction = expectedAction
      ? {
          tool: expectedAction,
          args: buildActionArgs(golden, expectedAction),
          rationale: `Approve ${expectedAction} for golden case ${golden.id}.`,
          risk: 'high' as const,
        }
      : undefined;
    return {
      schemaVersion: SCHEMA_VERSION,
      summary: resolve
        ? `Resolved golden case ${golden.id}.`
        : `Escalated golden case ${golden.id}.`,
      rootCause: `Deterministic oracle root cause for ${golden.id}.`,
      evidenceRefs,
      ...(proposedAction ? { proposedAction } : {}),
      outcome: resolve ? 'resolve' : 'escalate',
    };
  };

  return {
    triage: [triage],
    investigate,
    diagnose: [diagnose],
  };
}
