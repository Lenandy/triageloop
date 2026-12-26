import type {
  ApprovalRequest,
  JsonObject,
  ToolResult,
} from '../contracts';
import type { ToolPhase, ToolRegistry } from '../tools';
import type { ToolSummary } from './context-builder';
import type { RunTraceRecorder } from './run-trace-recorder';
import type { ActiveRun } from './run-types';

export interface AgentToolRunnerOptions {
  tools: ToolRegistry;
  recorder: RunTraceRecorder;
}

export class AgentToolRunner {
  constructor(private readonly options: AgentToolRunnerOptions) {}

  async invoke(
    run: ActiveRun,
    name: string,
    args: JsonObject,
    phase: ToolPhase,
    approval?: ApprovalRequest,
    idempotencyKey?: string,
  ): Promise<ToolResult> {
    const callPayload: JsonObject = { tool: name, args };
    if (approval) {
      callPayload.approvalId = approval.id;
    }
    if (idempotencyKey) {
      callPayload.idempotencyKey = idempotencyKey;
    }
    await this.options.recorder.recordEvent(run, 'tool_call', callPayload);
    const result = await this.options.tools.invoke(name, args, {
      phase,
      approval,
      idempotencyKey,
    });
    const payload: JsonObject = {
      tool: result.tool,
      ok: result.ok,
      summary: result.summary,
      durationMs: result.durationMs,
    };
    if (result.errorCode !== undefined) {
      payload.errorCode = result.errorCode;
    }
    if (result.error !== undefined) {
      payload.error = result.error;
    }
    if (result.risk !== undefined) {
      payload.risk = result.risk;
    }
    if (result.approvalId !== undefined) {
      payload.approvalId = result.approvalId;
    }
    if (result.idempotencyKey !== undefined) {
      payload.idempotencyKey = result.idempotencyKey;
    }
    await this.options.recorder.recordEvent(run, 'tool_result', payload);
    const summaryEntry: ToolSummary = {
      tool: result.tool,
      summary: result.summary,
      ok: result.ok,
    };
    if (result.errorCode !== undefined) {
      summaryEntry.errorCode = result.errorCode;
    }
    run.toolSummaries.push(summaryEntry);
    return result;
  }
}
