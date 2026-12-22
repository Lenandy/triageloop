# Tasks

## 1. 错误类型、Token 预算与 `llm_call`

- [x] 1.1 新增 `llm/llm-errors.ts`（`LlmConfigError`/`LlmProviderError`）与 `UnavailableLlmClient`；导出更新
- [x] 1.2 `context-builder` 增加 `estimateTokenCount`、`maxTokens` 预算与 `budget.maxTokens/estimatedTokens`；`TicketAgent` 默认 `contextMaxTokens=3000`；补单测
- [x] 1.3 `TraceEventTypeSchema` 增加 `llm_call`；`TicketAgent.generate` 成功时记录 `llm_call` 事件（task/model/promptVersion/schemaVersion/attempts/repaired/usage/latencyMs）；补契约与集成断言

## 2. OpenAI 兼容模型适配器

- [x] 2.1 实现 `infra/openai-compatible-llm-client.ts`（`ai` + `@ai-sdk/openai-compatible`，env 解析、按任务模型、可选 cost、JSON 提取、prompt 渲染、错误包装、不泄露 key）
- [x] 2.2 单测：env 校验/未知 provider/非法价格/密钥不泄露、prompt 与 repair 渲染、JSON 提取、注入 `generateTextImpl` 的 usage/cost/model 映射、provider 错误包装

## 3. Runtime 应用服务、组合根与 API/CLI

- [x] 3.1 实现 `runtime/ticket-runtime-service.ts` 与错误类型、`app-runtime.ts` 默认组合根（BM25/Hybrid 选择、env 加载、`allowUnconfiguredLlm`）
- [x] 3.2 实现 NestJS API controllers/DTO/错误映射，接入 `app.module.ts` 与 `main.ts`；边界检查加入 `@ai-sdk` 核心禁令与 `runtime` 核心模块
- [x] 3.3 实现 `runtime/ticket-cli.ts` 与 `cli/run-ticket.ts`（参数解析、`--decision` 默认 reject、同进程审批/恢复、`--json`），加 `run:ticket` 脚本与 `.env.example` 可选变量

## 4. 测试、文档与验收

- [x] 4.1 API 集成测试（Nest 测试模块 + FakeLlm）：三类工单、审批批准/拒绝/恢复、GET runs/tickets、400/404/409 映射、AppModule 健康检查与未配置模型 503
- [x] 4.2 CLI 测试（FakeLlm）：三类工单、默认拒绝、`--json`、非法参数；现有全部测试保持通过
- [x] 4.3 写 `docs/adr/0004-real-llm-runtime-api.md`，更新 README（API/CLI/env/S4 状态）与 `docs/pitfall-log.md`（如遇真实踩坑）
- [x] 4.4 跑全量门禁（typecheck/lint/test/validate:data/check:boundaries/build/test:e2e/openspec validate add-llm-runtime-and-api --strict）
- [x] 4.5 执行 OCR delegation 审查并修复问题，追加 S4 报告到 `docs/ocr-review-log.md`、S4 局部模块理解到 `docs/understanding-gates.md`
- [x] 4.6 提交推送并归档 `add-llm-runtime-and-api`，同步主规格（`llm-provider`、`token-budgeting`、`ticket-runtime-api`），更新 `HANDOFF.md`
