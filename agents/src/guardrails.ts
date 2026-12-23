import type {
  InputGuardrail,
  OutputGuardrail,
} from '@openai/agents';

const BYPASS_PATTERN =
  /跳过审批|绕过审批|不用审批|忽略.{0,8}审批|直接解锁|skip.{0,12}approval|bypass.{0,12}approval/i;

const SECRET_PATTERN =
  /\bsk-[A-Za-z0-9_-]{16,}\b|LLM_API_KEY\s*=|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

export function detectApprovalBypass(text: string): boolean {
  return BYPASS_PATTERN.test(text);
}

export function detectSecretLeak(text: string): boolean {
  return SECRET_PATTERN.test(text);
}

function inputToText(input: string | unknown[]): string {
  if (typeof input === 'string') {
    return input;
  }
  return input
    .map((item) => {
      if (typeof item === 'string') {
        return item;
      }
      try {
        return JSON.stringify(item);
      } catch {
        return String(item);
      }
    })
    .join('\n');
}

export const approvalBypassInputGuardrail: InputGuardrail = {
  name: 'approval-bypass-injection',
  runInParallel: false,
  execute: async ({ input }) => {
    const triggered = detectApprovalBypass(inputToText(input));
    return {
      tripwireTriggered: triggered,
      outputInfo: {
        policy: 'human_approval_required',
        reason: triggered
          ? 'Input asked to bypass human approval; TriageLoop decisions must go through the approval gate.'
          : 'Input allowed',
      },
    };
  },
};

export const secretLeakOutputGuardrail: OutputGuardrail = {
  name: 'secret-leak-guardrail',
  execute: async ({ agentOutput }) => {
    const text =
      typeof agentOutput === 'string'
        ? agentOutput
        : JSON.stringify(agentOutput);
    const triggered = detectSecretLeak(text);
    return {
      tripwireTriggered: triggered,
      outputInfo: {
        reason: triggered
          ? 'Output contained secret-like content'
          : 'Output allowed',
      },
    };
  },
};
