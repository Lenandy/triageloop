# Tasks

## 1. 依赖与模块

- [x] 1.1 安装用户批准的 `@modelcontextprotocol/sdk@^1.32.3`；`server/package.json` 增加 `mcp` 脚本
- [x] 1.2 实现 `server/src/mcp/mcp-tools.ts`（7 个只读工具白名单、输入 schemas、`ReadOnlyMcpBackend`，ToolRegistry 仅注册 read 工具）
- [x] 1.3 实现 `server/src/mcp/mcp-server.ts`（`createReadOnlyMcpServer` 注册 7 工具及 readOnly 标注；默认 context 支持 runtime JSON stores 与 seed fallback；`runStdioMcpServer`）与 `index.ts`
- [x] 1.4 实现 `server/src/cli/mcp-server.ts`（stdio 入口，不读 `.env`，stdout 只写协议）

## 2. 测试与文档

- [x] 2.1 `server/src/mcp/mcp-server.spec.ts`：用 SDK Client + InMemoryTransport 测 tools/list、7 个工具调用、结构化/文本返回、错误处理、写工具拒绝、白名单拒绝、seed fallback 不写盘、无 LLM 依赖
- [x] 2.2 写 `docs/adr/0008-readonly-mcp.md`，更新 README（MCP 章节、运行命令、客户端 stdio 配置示例、只读边界说明）
- [x] 2.3 跑全量门禁（server typecheck/lint/test/e2e/validate:data/check:boundaries/build/eval:agent、web typecheck/build、openspec validate --strict）
- [x] 2.4 用真实 stdio 进程做一次 MCP 客户端冒烟（`tools/list` + `get_user` + `list_tickets`，不调用 DeepSeek）
- [x] 2.5 OCR delegation 审查并修复问题，追加 MCP 报告到 `docs/ocr-review-log.md`、局部模块理解到 `docs/understanding-gates.md`
- [x] 2.6 提交推送并归档 `add-readonly-mcp`，同步主规格 `readonly-mcp`，更新 `HANDOFF.md`，打新 tag（如 `v0.2.0`）
