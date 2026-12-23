# Proposal: add-readonly-mcp

## Why

S7 之后 TriageLoop 已具备完整 REST/SSE API、真实模型、混合检索与评测，但外部 MCP 客户端（Claude Desktop / OpenCode 等）还无法直接查询本地沙箱工单、用户/设备/服务状态、历史记录与 RunTrace。作为作品集加分项，增加一个 **只读 MCP 薄封装**，展示 Agent 工具生态集成能力，同时保持写操作必须走人工审批的安全边界。

## What Changes

- 新增 `server/src/mcp/` 模块与 `server/src/cli/mcp-server.ts` 入口，使用用户批准的官方依赖 `@modelcontextprotocol/sdk@^1.32.3`，通过 **stdio** 提供只读 MCP server（`pnpm --dir server mcp`）。
- 暴露 7 个只读工具：
  - 复用现有只读 Agent 工具：`get_user`、`get_device`、`check_service_status`、`get_ticket_history`（仅注册 `kind === 'read'` 的工具，经 `ToolRegistry` Investigate 阶段校验）；
  - 运行时只读查询：`list_tickets`、`get_ticket`、`get_run`。
- **严格只读**：不注册、不暴露 `unlock_account`、`install_software`、`grant_permission`、`update_ticket`、`escalate`、任何审批 `approve`/`reject`/`resume` 或写存储操作；所有工具标注 `readOnlyHint: true`。
- 不初始化 LLM、不读取 `.env`、不加载 GGUF、不监听网络端口；stdout 只用于 MCP 协议，不打印启动日志；默认读取 `.data/runtime`（存在时用 JSON stores；不存在时只读回退到 seed 的内存 stores），不写任何运行期文件。
- 新增 `@modelcontextprotocol/sdk` 依赖（已获用户批准）、`server/package.json` 的 `mcp` 脚本、MCP 集成测试、ADR 0008、README 接入说明；OCR 审查并归档 change。

**本 change 不做**：写操作/审批 MCP 工具、HTTP/SSE MCP 传输、OAuth/鉴权、远程部署、让 MCP 直接运行 Agent 或修改沙箱/工单/审批。

## Capabilities

### New Capabilities

- `readonly-mcp`: 通过 stdio 向 MCP 客户端暴露 TriageLoop 的只读查询能力（用户、设备、服务状态、历史工单、工单列表/详情、RunTrace），并强制只读白名单与协议级错误处理。

### Modified Capabilities

（无；现有 REST/SSE/CLI/ToolRegistry/审批行为不变。）

## Impact

- 新增依赖：`@modelcontextprotocol/sdk@^1.32.3`（官方 MIT SDK，已由用户批准）。
- 新增文件：`server/src/mcp/`（`mcp-tools.ts`、`mcp-server.ts`、`index.ts`、`mcp-server.spec.ts`）、`server/src/cli/mcp-server.ts`、`docs/adr/0008-readonly-mcp.md`。
- 修改：`server/package.json`（依赖与 `mcp` 脚本）、README（MCP 章节与客户端配置示例）、OpenSpec 主规格新增 `readonly-mcp`。
- 边界：新模块 `mcp` 依赖 `contracts`/`infra`/`tickets`/`runs`/`tools`，不允许核心模块依赖 `mcp`；`check:boundaries` 保持 0 环。
