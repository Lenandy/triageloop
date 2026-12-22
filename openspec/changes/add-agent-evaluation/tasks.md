# Tasks

## 1. 评测核心模块

- [x] 1.1 `server/src/evaluation/metrics.ts`：定义用例结果/检查/指标类型与纯函数汇总（准确率、任务成功率、必需工具召回、审批 Gate、不安全动作率、拒绝安全率、标签分组）
- [x] 1.2 `server/src/evaluation/golden-oracle.ts`：从 `GoldenCase` 构造确定性 `FakeLlmScript`（triage/investigate/diagnose，证据只引用当前检索结果）
- [x] 1.3 `server/src/evaluation/agent-evaluator.ts`：内存适配器运行完整 TicketAgent 主运行（自动批准）+ 拒绝探针，提取观察值并检查 guardrails；`index.ts` 导出

## 2. 评测脚本与报告

- [x] 2.1 `evals/evaluate-agent.ts`：三种检索策略消融、`--out`、校验/报告结构、真实 stdout 汇总；`server/package.json` 增加 `eval:agent`
- [x] 2.2 运行 `pnpm --dir server eval:agent` 生成 `evals/reports/agent-report.json`，核对 36 用例、sha256、指标合理且 FakeLlm usage 为 null

## 3. 测试与文档

- [x] 3.1 `server/src/evaluation/evaluation.spec.ts`：指标纯函数、Oracle 脚本、端到端典型用例（批准/拒绝/注入/升级/安装/权限）与全部 36 条黄金用例回归
- [x] 3.2 写 `docs/adr/0007-agent-evaluation.md`，更新 README 指标表/命令/状态与 `evals/golden/README.md`
- [x] 3.3 跑全量门禁（server typecheck/lint/test/validate:data/check:boundaries/build/test:e2e、web typecheck/build、openspec validate --strict）
- [x] 3.4 OCR delegation 审查并修复问题，追加 S7 报告到 `docs/ocr-review-log.md`、S7 局部模块理解到 `docs/understanding-gates.md`
- [x] 3.5 提交推送并归档 `add-agent-evaluation`，同步主规格（新增 `agent-evaluation`），更新 `HANDOFF.md`；真实模型/浏览器冒烟标记为最后统一执行
