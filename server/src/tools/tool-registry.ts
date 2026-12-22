import { isDeepStrictEqual } from 'node:util';
import {
  SCHEMA_VERSION,
  ToolResultSchema,
  type ToolErrorCode,
  type ToolResult,
  type ToolRisk,
} from '../contracts';
import type {
  AgentTool,
  ToolExecutionContext,
  ToolPhase,
} from './agent-tool';

interface FailureInput {
  tool: string;
  summary: string;
  error: string;
  errorCode: ToolErrorCode;
  durationMs: number;
  risk?: ToolRisk;
}

function formatIssues(error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.map(String).join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

export class ToolRegistry {
  private readonly tools = new Map<string, AgentTool>();

  constructor(tools: AgentTool[] = []) {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  register(tool: AgentTool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    if (tool.risk === 'high' && !tool.requiresApproval) {
      throw new Error(`High-risk tool must require approval: ${tool.name}`);
    }
    if (tool.kind === 'lifecycle' && tool.modelVisible) {
      throw new Error(`Lifecycle tool must not be model-visible: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  get(name: string): AgentTool | undefined {
    return this.tools.get(name);
  }

  list(): AgentTool[] {
    return [...this.tools.values()];
  }

  listAgentTools(): AgentTool[] {
    return this.list().filter((tool) => tool.modelVisible);
  }

  listForPhase(phase: ToolPhase): AgentTool[] {
    if (phase !== 'Investigate' && phase !== 'Verify') {
      return [];
    }
    return this.listAgentTools().filter((tool) => tool.kind === 'read');
  }

  async invoke(
    name: string,
    rawArgs: unknown,
    ctx: ToolExecutionContext,
  ): Promise<ToolResult> {
    const startedAt = performance.now();
    const elapsed = (): number =>
      Math.max(0, Math.round(performance.now() - startedAt));

    const tool = this.tools.get(name);
    if (!tool) {
      return this.failure({
        tool: name,
        summary: `Unknown tool: ${name}`,
        error: `Tool "${name}" is not registered`,
        errorCode: 'UNKNOWN_TOOL',
        durationMs: elapsed(),
      });
    }

    const parsed = tool.argsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return this.failure({
        tool: name,
        risk: tool.risk,
        summary: `Invalid arguments for ${name}`,
        error: formatIssues(parsed.error),
        errorCode: 'INVALID_ARGS',
        durationMs: elapsed(),
      });
    }

    if (!this.isAllowedInPhase(tool, ctx.phase)) {
      return this.failure({
        tool: name,
        risk: tool.risk,
        summary: `Tool ${name} is not allowed in phase ${ctx.phase}`,
        error: `Tool ${name} (${tool.kind}) is not allowed in phase ${ctx.phase}`,
        errorCode: 'FORBIDDEN_IN_PHASE',
        durationMs: elapsed(),
      });
    }

    if (tool.requiresApproval) {
      const approval = ctx.approval;
      if (!approval || approval.status !== 'approved') {
        return this.failure({
          tool: name,
          risk: tool.risk,
          summary: `Tool ${name} requires explicit approval`,
          error: `Tool ${name} requires an approved approval record`,
          errorCode: 'APPROVAL_REQUIRED',
          durationMs: elapsed(),
        });
      }
      if (
        approval.tool !== tool.name ||
        !isDeepStrictEqual(approval.args, parsed.data)
      ) {
        return this.failure({
          tool: name,
          risk: tool.risk,
          summary: `Approval does not match requested action for ${name}`,
          error: `Approval record does not match tool "${name}" or its arguments`,
          errorCode: 'APPROVAL_MISMATCH',
          durationMs: elapsed(),
        });
      }
    }

    try {
      const outcome = await tool.execute(parsed.data, ctx);
      return ToolResultSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        tool: name,
        ok: true,
        summary: outcome.summary,
        data: outcome.data,
        durationMs: elapsed(),
        risk: tool.risk,
        approvalId: tool.requiresApproval ? ctx.approval?.id : undefined,
        idempotencyKey: ctx.idempotencyKey,
      });
    } catch (error) {
      return this.failure({
        tool: name,
        risk: tool.risk,
        summary: `Tool ${name} failed`,
        error: error instanceof Error ? error.message : String(error),
        errorCode: 'EXECUTION_FAILED',
        durationMs: elapsed(),
      });
    }
  }

  private isAllowedInPhase(tool: AgentTool, phase: ToolPhase): boolean {
    if (tool.kind === 'read') {
      return phase === 'Investigate' || phase === 'Verify';
    }
    if (tool.kind === 'write') {
      return phase === 'Act';
    }
    return phase === 'lifecycle';
  }

  private failure(input: FailureInput): ToolResult {
    return ToolResultSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      tool: input.tool,
      ok: false,
      summary: input.summary,
      error: input.error,
      errorCode: input.errorCode,
      durationMs: input.durationMs,
      risk: input.risk,
    });
  }
}
