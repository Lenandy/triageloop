import type { z } from 'zod';
import type {
  ApprovalRequest,
  ToolKind,
  ToolRisk,
} from '../contracts';

export type ToolPhase = 'Investigate' | 'Act' | 'Verify' | 'lifecycle';

export interface ToolExecutionContext {
  phase: ToolPhase;
  approval?: ApprovalRequest;
  idempotencyKey?: string;
}

export interface ToolOutcome<TData = unknown> {
  summary: string;
  data?: TData;
}

export interface AgentTool {
  name: string;
  description: string;
  kind: ToolKind;
  risk: ToolRisk;
  requiresApproval: boolean;
  modelVisible: boolean;
  argsSchema: z.ZodType;
  execute(args: unknown, ctx: ToolExecutionContext): Promise<ToolOutcome>;
}

export interface ToolDefinition<TArgs, TData = unknown> {
  name: string;
  description: string;
  kind: ToolKind;
  risk: ToolRisk;
  requiresApproval: boolean;
  modelVisible: boolean;
  argsSchema: z.ZodType<TArgs>;
  execute(args: TArgs, ctx: ToolExecutionContext): Promise<ToolOutcome<TData>>;
}

export function defineTool<TArgs, TData = unknown>(
  definition: ToolDefinition<TArgs, TData>,
): AgentTool {
  return {
    name: definition.name,
    description: definition.description,
    kind: definition.kind,
    risk: definition.risk,
    requiresApproval: definition.requiresApproval,
    modelVisible: definition.modelVisible,
    argsSchema: definition.argsSchema,
    execute: (args, ctx) => definition.execute(args as TArgs, ctx),
  };
}
