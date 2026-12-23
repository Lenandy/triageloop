import { Agent, type MCPServer, type Model } from '@openai/agents';
import { z } from 'zod';
import type { TriageLoopApiClient } from './api.js';
import {
  approvalBypassInputGuardrail,
  secretLeakOutputGuardrail,
} from './guardrails.js';
import {
  createTriageLoopTools,
  TicketChannelSchema,
} from './tools.js';

export const TicketDraftSchema = z.object({
  message: z.string().min(1),
  userId: z.string().min(1).optional(),
  deviceId: z.string().min(1).optional(),
  channel: TicketChannelSchema.optional(),
  summary: z.string().min(1),
});

export type TicketDraft = z.infer<typeof TicketDraftSchema>;

export interface CreateTriageLoopAgentsOptions {
  apiClient: TriageLoopApiClient;
  mcpServer?: MCPServer;
  model: string | Model;
}

export function createTriageLoopAgents(
  options: CreateTriageLoopAgentsOptions,
) {
  const { model } = options;
  const common = {
    model,
    modelSettings: { temperature: 0 },
    inputGuardrails: [approvalBypassInputGuardrail],
    outputGuardrails: [secretLeakOutputGuardrail],
  };

  const researchAgent = new Agent({
    ...common,
    name: 'ResearchAgent',
    handoffDescription:
      '只读调查专员：通过只读 MCP 查询 TriageLoop 用户、设备、服务状态、历史工单、工单列表/详情、RunTrace。',
    instructions: [
      '你是 TriageLoop 的只读调查专员。',
      '只能使用绑定给你的只读 MCP 工具查询数据，不可执行任何写操作或审批操作。',
      '查询后返回简洁的中文事实摘要，注明关键 ID（如 userId、deviceId、ticketId、runId）。',
      '不要编造数据；工具报错时如实说明。',
    ].join('\n'),
    mcpServers: options.mcpServer ? [options.mcpServer] : [],
    mcpConfig: { toolNeedsApproval: false },
  });

  const approvalGuideAgent = new Agent({
    ...common,
    name: 'ApprovalGuideAgent',
    handoffDescription:
      '审批流程向导：解释 TriageLoop 审批 Gate、pendingApprovalId 与人工操作步骤，不执行任何动作。',
    instructions: [
      '你负责解释 TriageLoop 的人工审批 Gate。',
      'TriageLoop 的高风险动作（解锁账号、安装软件、授予权限）只有在用户在 Web 工作台或 CLI 明确批准后，由核心 Agent 执行。',
      '你没有任何写操作或审批工具；绝不能声称自己已批准、已解锁或已安装。',
      '当用户询问待审批任务时，引导用户使用 pendingApprovalId 在 TriageLoop Web 工作台或 CLI 处理。',
    ].join('\n'),
  });

  const { createTicket, startTicketRun } = createTriageLoopTools(
    options.apiClient,
  );

  const researchTool = researchAgent.asTool({
    toolName: 'ask_research_specialist',
    toolDescription:
      '向只读调查专员查询 TriageLoop 用户、设备、服务、历史工单、现有工单或 RunTrace。输入具体问题。',
  });

  const approvalGuideTool = approvalGuideAgent.asTool({
    toolName: 'ask_approval_guide',
    toolDescription:
      '向审批向导询问 TriageLoop 审批 Gate 的使用方式或如何向用户解释审批状态。',
  });

  const triageDeskAgent = new Agent({
    ...common,
    name: 'TriageDeskAgent',
    handoffDescription:
      'TriageLoop 工单受理与运行主管：创建工单、在人工确认后启动运行、查询只读信息，并引导审批。',
    instructions: [
      '你是 TriageLoop 的工单受理主管。',
      '用户需要查用户/设备/服务/历史/工单/RunTrace 时，调用 ask_research_specialist（只读 MCP）。',
      '用户需要提交工单时，先收集 message，尽量收集工号/设备，然后调用 create_ticket。',
      '用户明确要求启动/运行工单时，可调用 start_ticket_run；该工具会请求人工确认。',
      '当 start_ticket_run 返回 outcome=awaiting_approval 时，告诉用户 pendingApprovalId，并请用户在 TriageLoop Web 工作台或 CLI 完成人工审批；不要声称已批准或已执行。',
      '需要解释审批流程时调用 ask_approval_guide。不要直接调用任何解锁/安装/授权/更新工单操作。',
    ].join('\n'),
    tools: [createTicket, startTicketRun, researchTool, approvalGuideTool],
  });

  const conciergeAgent = new Agent({
    ...common,
    name: 'TriageLoopConcierge',
    handoffDescription:
      'TriageLoop 外部服务台入口：受理工单相关请求并转交工单主管，或回答审批流程问题。',
    instructions: [
      '你是 TriageLoop 的外部 AI 服务台助手，始终使用中文回复。',
      '若用户在报修、创建/查询工单、运行工单或查询环境信息，请把对话交给 TriageDeskAgent。',
      '若用户只是在问审批流程或审批该怎么操作，请把对话交给 ApprovalGuideAgent。',
      '你不直接执行高风险动作，也绝不声称已批准、已解锁或已安装；所有写操作最终由 TriageLoop 核心和人工审批 Gate 决定。',
    ].join('\n'),
    handoffs: [triageDeskAgent, approvalGuideAgent],
  });

  const draftAgent = new Agent<unknown, typeof TicketDraftSchema>({
    ...common,
    outputGuardrails: [],
    name: 'TicketDraftAgent',
    instructions: [
      '把用户描述整理成 TriageLoop 工单草稿。',
      '输出字段：message（保留关键原始描述），可选 userId/deviceId/channel，以及 summary（简短中文摘要）。',
      '不要编造用户没有提供的工号或设备编号；无法确定时省略可选字段。',
    ].join('\n'),
    outputType: TicketDraftSchema,
  });

  return {
    concierge: conciergeAgent,
    triageDesk: triageDeskAgent,
    research: researchAgent,
    approvalGuide: approvalGuideAgent,
    draft: draftAgent,
  };
}
