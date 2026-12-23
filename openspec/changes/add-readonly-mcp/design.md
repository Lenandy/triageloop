# Design: add-readonly-mcp

## Context

TriageLoop 已有 4 个只读 Agent 工具（`get_user`、`get_device`、`check_service_status`、`get_ticket_history`）与 REST/SSE/CLI 运行时；S7 之前用户已批准新增 `@modelcontextprotocol/sdk@^1.32.3`（官方 TypeScript SDK，MIT）。本 change 以最小改动增加 stdio 只读 MCP server，作为 Agent 工具生态加分项，不改变现有审批/写入安全边界。

## Goals / Non-Goals

**Goals**：stdio MCP server；7 个只读工具；复用现有工具与存储；无 LLM/`.env`/GGUF 依赖；只读白名单双重保护；可测试（in-memory transport）；文档/ADR/OCR/OpenSpec 完整。

**Non-Goals**：任何写/审批/恢复 MCP 工具、HTTP/SSE MCP、OAuth、远程服务、MCP resources/prompts、修改核心 Agent/审批行为、读取 `.env`。

## Decisions

### 1. 依赖与协议入口

- 依赖：`@modelcontextprotocol/sdk@^1.32.3`（用户明确批准；官方 MIT SDK，支持 Zod 4）。
- 使用高层 `McpServer` + `StdioServerTransport`；server info：`{ name: 'triageloop-readonly', version: '0.1.0' }`（版本可来自包版本常量）。
- 所有工具用 `registerTool(name, { title, description, inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }, handler)` 注册；不注册任何写工具。
- `server/package.json` 增加 `"mcp": "ts-node --transpile-only src/cli/mcp-server.ts"`。
- stdio 进程 stdout 只允许 SDK 写协议帧；入口错误用 `console.error` 并设置 `process.exitCode = 1`，不打印启动 banner 到 stdout。

### 2. 模块、端口与依赖方向（写码前必答）

- 新增非 core 模块 `server/src/mcp/`：
  - `mcp-tools.ts`：只读工具名联合类型、输入 schemas、`ReadOnlyMcpBackend`（持有 `SandboxStore`/`TicketStore`/`RunStore` 与只转运只读工具的 `ToolRegistry`）。
  - `mcp-server.ts`：`createReadOnlyMcpServer(context)` 创建并注册 7 工具；`createDefaultMcpContext(options?)` 选择 JSON stores（runtime 文件存在）或 seed fallback 的内存 stores；`runStdioMcpServer()` 连接 `StdioServerTransport`。
  - `index.ts` 导出。
- `server/src/cli/mcp-server.ts`：仅加载并调用 `runStdioMcpServer()`，不调用 `loadEnvFileIfPresent`。
- 依赖方向：`cli -> mcp -> { contracts, infra, tickets, runs, tools }`；`mcp` 不导入 `agent`/`llm`/`rag`/`api`；核心模块不导入 `mcp`，无环。边界检查保持通过。
- 默认数据上下文：`runtimeDir = getDefaultRuntimeDir()`、`seedDir = getDefaultSeedDir()`；若 `sandbox.json` 与 `tickets.json` 都存在则用 `JsonSandboxStore`/`JsonTicketStore`/`JsonRunStore`（读方法不写文件）；若缺失则 `loadSandboxSeed(seedDir)` 后用 `InMemorySandboxStore`/`InMemoryTicketStore`（只读回退），Trace 用 `JsonRunStore`（不存在时 `list` 返回空）。不自动调用 reset，不写文件。

### 3. 工具契约与只读护栏

| MCP 工具 | 输入 schema（Zod raw shape） | 后端行为 |
|---|---|---|
| `get_user` | `{ userId: z.string().min(1) }` | `ToolRegistry.invoke('get_user', args, { phase: 'Investigate' })` |
| `get_device` | `{ userId?: string, deviceId?: string }` | 同上（至少一个参数由 ToolRegistry schema 校验） |
| `check_service_status` | `{ service: ServiceNameSchema }` | 同上 |
| `get_ticket_history` | `{ userId: string, category?: TicketCategorySchema }` | 同上 |
| `list_tickets` | `{}` | `TicketStore.list()` |
| `get_ticket` | `{ ticketId: z.string().min(1) }` | `TicketStore.get()`，不存在抛错 |
| `get_run` | `{ runId: z.string().min(1) }` | `RunStore.get()`，不存在抛错 |

- 后端构造 `ToolRegistry` 时只传入 `createBuiltinTools({ sandbox, tickets }).filter(tool => tool.kind === 'read')`；即使误调用高风险/生命周期工具名也只会得到 `UNKNOWN_TOOL`。
- `ReadOnlyMcpBackend.invokeReadOnlyTool(name, args)` 先检查 `READ_ONLY_MCP_TOOLS` 白名单（7 个），不在白名单直接抛只读错误，不触碰任何 Store/ToolRegistry 写方法。
- 成功返回 MCP `CallToolResult`：
  - `structuredContent: { summary: string, data: unknown }`；
  - `content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(data, null, 2)}` }]`；
  - 工具错误统一捕获为 `{ isError: true, content: [{ type:'text', text: message }] }`，不让异常冒泡导致 stdio 进程崩溃。
- 验证复用现有工具 Zod schema（双层验证：MCP SDK schema + ToolRegistry），不复制业务逻辑。

### 4. 测试与验证

- `server/src/mcp/mcp-server.spec.ts` 使用 SDK `Client` + `InMemoryTransport.createLinkedPair()`（或直接调用 app handler）：
  - `tools/list` 仅返回 7 个只读工具，`annotations.readOnlyHint === true`；
  - 调用 4 个只读 Agent 工具返回结构化数据（如 `get_user U1008`、`get_device`、`check_service_status vpn`、`get_ticket_history`）；
  - `list_tickets`/`get_ticket`/`get_run` 成功（InMemoryRunStore 预置 Trace）；
  - 不存在 ticket/run、非法参数（`get_user ""`、`get_device {}`）返回错误且客户端仍可继续调用；
  - 调用 `unlock_account`/`install_software`/`grant_permission`/`update_ticket`/`escalate` 被拒绝，沙箱与工单 stores 未被修改；
  - 直接测试 `ReadOnlyMcpBackend` 白名单拒绝写工具；
  - 默认 context 使用临时 runtime 缺失时 seed fallback，且不创建 runtime 文件；
  - CLI `--help`/启动不打印非协议内容到 stdout（若加 help 仅 stderr 或手动忽略）；至少测试 `createDefaultMcpContext` 不写盘。
- 全量门禁：server typecheck/lint/test/e2e/validate:data/check:boundaries/build/eval:agent，web typecheck/build，openspec validate --strict。
- 真实 MCP 冒烟：本地用 SDK Client 通过 Stdio transport 启动 `pnpm --dir server mcp`（或 build 后 node），列出工具并调用 `get_user`/`list_tickets`；不调用 DeepSeek。

## Risks / Trade-offs

- SDK 传递依赖较多（hono/express/ajv 等），但只用于本地 stdio，不启动 HTTP；已获用户批准。
- `JsonRunStore`/JSON stores 要求 runtime 文件存在；提供 seed fallback 避免首次启动不可用，但 fallback 读取的是种子快照而非当前运行状态（无 runtime 文件时本来也没有运行状态）。
- MCP 客户端生态对 `structuredContent` 支持程度不同；同时返回 text JSON 与 structuredContent 兼容。
- 只读 MCP 无法演示“审批写入”，这是安全边界而非缺陷；写操作继续通过 REST/CLI/Web。

## Migration Plan

无数据/API 迁移；新增可选脚本与依赖。回滚：移除 `server/src/mcp/`、CLI 入口、`mcp` 脚本与依赖，恢复 lockfile/package.json。

## Open Questions

无。
