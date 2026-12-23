# Tasks

## 1. SQLite 基础设施

- [x] 1.1 `server/src/infra/sqlite-database.ts`：`RuntimeStoreKind`/`resolveRuntimeStoreKind`、路径、WAL/busy_timeout/schema、`withSqliteDatabase`（含 readOnly）、事务 helper、`SqliteRuntimeError`/`RuntimeStoreConfigError`
- [x] 1.2 `server/src/infra/sqlite-stores.ts`：SqliteSandbox/Ticket/Approval/Run/PausedRun stores + `resetSqliteRuntimeData`，并导出；更新 `infra/index.ts`、`reset-runtime.ts`（JSON+SQLite 重置、resetFiles）
- [x] 1.3 `concurrency` 核心模块（`KeyedLock` + `InMemoryKeyedLock`），更新边界脚本（CORE_MODULES 加 concurrency、核心禁 `node:sqlite`）

## 2. 运行时接入与并发锁

- [x] 2.1 `app-runtime.ts`：`runtimeStore` 选项/env 选择 SQLite stores，共享 `InMemoryKeyedLock` 注入 TicketAgent/ApprovalService
- [x] 2.2 `approval-service.ts`：`lock` 选项 + `approval:<id>` 串行 decide；`ticket-agent.ts`：`lock` 选项 + `run-resume:<runId>`、`ticket-run:<ticketId>` 串行
- [x] 2.3 `mcp-server.ts`：sqlite 模式只读 SQLite（db 存在）或 seed 内存回退（不创建文件）

## 3. 测试

- [x] 3.1 `sqlite-stores.spec.ts`：五 store 往返/重启持久化/校验、reset 默认/all、缺失 DB/坏数据错误、readOnly 拒绝写、并发写入
- [x] 3.2 `keyed-lock.spec.ts` + `approval-service.spec.ts` 并发 decide + `ticket-agent` 并发 resume + SQLite 运行时端到端暂停→并发恢复；`mcp-server.spec.ts` SQLite 只读/回退
- [x] 3.3 `pnpm --dir server typecheck`、`lint`、`test`、`test:e2e`、`validate:data`、`check:boundaries`、`build`、`eval:agent`

## 4. 文档与交付

- [x] 4.1 更新 README（`TRIAGELOOP_RUNTIME_STORE=sqlite`、SQLite 文件、锁语义/限制、MCP SQLite 只读）；新增 `docs/adr/0011-sqlite-runtime-locks.md`
- [x] 4.2 全量门禁（含 `openspec validate add-sqlite-runtime-locks --strict`、web/agents 不回归）
- [x] 4.3 OCR delegation 审查、追加 `docs/ocr-review-log.md` 与 `docs/understanding-gates.md`，更新 HANDOFF
- [ ] 4.4 提交推送、归档并同步主规格 `sqlite-runtime-locks`、打 tag（如 `v0.5.0`）
