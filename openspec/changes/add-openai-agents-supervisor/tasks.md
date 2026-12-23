# Tasks

## 1. 脚手架与基础设施

- [x] 1.1 创建独立 `agents/`（package.json/tsconfig/pnpm-workspace.yaml allowBuilds esbuild）；安装 `@openai/agents@^0.25.0`、`zod` 与 dev 工具；确认 `tsx`/typecheck 可运行
- [x] 1.2 `src/config.ts`（env/根 `.env` 加载与校验，不打印 key）、`src/api.ts`（REST client）、`src/guardrails.ts`（注入/密钥 guardrails）、`src/tracing.ts`（LocalTraceProcessor + configureLocalTracing 本地 JSONL，无云导出）

## 2. SDK Supervisor 实现

- [x] 2.1 `src/tools.ts`：create_ticket、start_ticket_run（needsApproval:true）、MCPServerStdio 只读白名单配置
- [x] 2.2 `src/agents.ts`：Concierge/TriageDesk/Research/ApprovalGuide/TicketDraft agents；handoffs + agents-as-tools + guardrails + outputType
- [x] 2.3 `src/runtime.ts`：DeepSeek OpenAIProvider Runner、运行时组装（含 MCP 连接/关闭）、runSupervisorTurn（HITL approve/reject/resume、streaming 事件、文本增量、maxTurns、结果）
- [x] 2.4 `src/cli.ts`：交互多轮（MemorySession）、`--message`、`--draft`、`--no-stream`、`--auto-approve-tools`、`--help`；错误与 tripwire 处理

## 3. 测试与文档

- [x] 3.1 `test/supervisor.test.ts`（node:test + ScriptedModel/fake API）：配置错误、API/tools、guardrails、HITL approve/reject、structured output、sessions、streaming、本地 tracing、编排配置；不调用真实模型
- [x] 3.2 `pnpm --dir agents typecheck`、`pnpm --dir agents test` 通过；真实 DeepSeek 小规模 CLI 冒烟：`--draft` 与 `--message`（handoff + MCP 只读查询 + streaming）通过
- [x] 3.3 写 `docs/adr/0009-openai-agents-supervisor.md`，更新 README（SDK Supervisor 架构、运行、DeepSeek env、SDK 能力矩阵、安全边界/未做项）
- [x] 3.4 更新 `.github/workflows/ci.yml` 添加 agents job；运行全量门禁与 `openspec validate add-openai-agents-supervisor --strict`
- [x] 3.5 OCR delegation 审查并修复，追加报告到 `docs/ocr-review-log.md`、局部模块理解到 `docs/understanding-gates.md`
- [x] 3.6 提交推送并归档并将主规格同步 `agent-sdk-supervisor`，更新 HANDOFF，打 tag `v0.3.0`
