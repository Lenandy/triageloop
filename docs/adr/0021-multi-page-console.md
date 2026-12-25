# ADR 0021：多页面控制台与只读观测 API

- **状态**：Accepted
- **日期**：2026-12-24
- **关联文档**：`docs/frontend-pages-plan.md`（页面规划与 API 契约 v1）

## 背景

原有 `web/` 是单页工作台：工单运行、证据引用、审批 Gate 与 RunTrace 全部集中在同一页面，缺少总览、审批中心、运行历史、知识库检索、评测报告与平台审计入口。后端虽然已持久化 tickets / approvals / runs、评测报告、沙箱文档与审计日志，但只有单条查询接口，没有聚合/列表只读 API；同时 `web/vite.config.ts` 缺少 `/tenants` 代理，租户管理在 dev 下无法工作。

## 决策

1. **前端信息架构（`web/`）**
   - 使用零新增依赖的轻量 hash 路由（`web/src/lib/router.ts`）承载 8 个页面：总览 `#/overview`（默认落地）、工单工作台 `#/workbench`、审批中心 `#/approvals`、运行历史 `#/runs`、知识库 `#/knowledge`、评测与质量 `#/evaluations`、AI 助手 `#/assistant`、平台管理 `#/admin`；支持 `?ticket=&run=`、`?focus=`、`#/runs/<runId>` 等深链。
   - 统一使用 Corporate Clean 视觉（通过 StyleKit MCP 获取 tokens/recipe/brief/lint）：浅 slate 画布、白色卡片 + 细边框 + `rounded-xl`、单一 blue 主色、状态语义色克制使用、内联 SVG 图标、统一 hover/active/focus-visible 与 `prefers-reduced-motion`；重构登录页与全部既有组件以保持风格一致。
   - 不引入 react-router / Redux / Zustand / UI 库 / 图表库；全局只保留认证态、健康检查与待审批角标（`GET /approvals` + 30s 低频轮询 + 自定义刷新事件），页面级状态自治并处理请求竞态。
   - 保留全部既有安全语义：Core Token 与 Agents Token 分别只存 `sessionStorage`、不打印 token、401 全局登出、核心工单 SSE 仍用 fetch 流并在 `result` / `run_error` 后立即关闭不自动重连、审批拒绝为默认安全选项、修改参数 JSON 前端校验、OIDC 入口与平台管理员权限提示。
   - Supervisor 从工作台移到独立 `#/assistant` 页面，保留 fetch POST SSE、工具审批中断、独立 `AGENTS_HTTP_TOKEN` 与离线提示。
   - `web/vite.config.ts` dev proxy 覆盖 `/tickets`、`/approvals`、`/runs`、`/health`、`/auth`、`/tenants`、`/overview`、`/evaluations`、`/knowledge`、`/system`、`/admin` 与 `/api/agents`。

2. **后端只读观测 API（`server/src/insights/` + `server/src/api/`）**
   - `insights` 模块为纯 TypeScript 服务，不依赖 Nest；`api` controller 只做鉴权/参数校验/错误映射；核心 `runtime` 仅新增 `listRuns()` / `listApprovals()` 并同步 `TenantRuntimeRegistry` 委托。
   - 新增接口（全部走现有 `RateLimitGuard + AuthGuard`，带租户隔离的接口经 `resolveTenantRuntime`）：
     - `GET /approvals`：当前租户审批列表，按 `requestedAt` 降序。
     - `GET /runs`：当前租户运行摘要列表（由 Trace 推导 state/outcome/pendingApprovalId/tools/errorCount，`startedAt` 降序；完整 Trace 仍走 `GET /runs/:runId`）。
     - `GET /overview`：聚合工单/审批/运行统计、最近 5 条运行/待审批/工单与评测 headline（优先真实模型报告，其次离线 FakeLlm；无报告为 null）。
     - `GET /evaluations`：读取 `evals/reports/{agent-report-real,agent-report,retrieval-report}.json` 并归一化为统一结构（缺失/损坏文件跳过，不报错）。
     - `GET /knowledge/docs`、`POST /knowledge/search`：全局只读知识库文档分块与检索试玩；使用与 Agent 相同的已配置检索器（无 `EMBEDDING_MODEL_PATH` 为 BM25，配置后 Hybrid），查询 `trim` 后 1–500 字、`topK` 1–10 默认 5。
     - `GET /system/info`：需 `role === 'admin'`；返回认证/OIDC/存储类型、检索策略与 embedding 文件名、LLM provider/configured/model、prompt/schema 版本；不返回密钥、完整路径或任何 token。
     - `GET /admin/audit-logs?limit=200`：需平台管理员（复用 `TenantManagementService.assertPlatformAdmin` 与 `/tenants` 相同规则）；读取 `AuditLog` 最近有效记录（最新在前，limit 1–500 默认 100，非法 400，跳过坏行，文件不存在返回 []）。
   - `EvaluationReportService` 严格归一化字段并给缺失项填 `null` / `[]`，不向客户端暴露文件系统路径（除固定 `sourceFile` 名）。

3. **校验与测试**
   - 新增 `server/src/insights/insights.spec.ts`（run 摘要/overview/评测归一化/知识服务/系统信息/运行时列表/AuditLog 读取）与 `server/src/api/insights-api.spec.ts`（列表排序、overview 聚合、evaluations、knowledge 校验、system info 角色与脱敏、admin audit 平台管理员与 limit、租户隔离与 viewer POST 403）。
   - 前端通过 `typecheck`、`build`、StyleKit lint（0 违规）及隔离后端的真实浏览器冒烟；未触发真实 LLM 工单运行、未写入真实运行期数据。

## 后果

- 用户可在统一控制台内完成「总览 → 工作台处置 → 审批中心 → 运行历史 → 知识库 → 评测 → AI 助手 → 平台管理」闭环；旧工作台行为与安全边界保持不变。
- `GET /overview`、`GET /runs`、`GET /approvals` 的状态由运行期存储读取，数据量增大时列表响应体仍较小（`/runs` 不带完整 events）；`/overview` 会读取全部 Trace 聚合统计，本地优先场景可接受。
- `/evaluations` 与 `/knowledge/*` 是全局只读数据，不按租户隔离；`POST /knowledge/search` 因现有 AuthGuard 的只读角色规则对 `viewer` 返回 403（前端按普通错误提示），所有新增读取接口 viewer 可用。
- `system/info` 的 `admin` 是角色级权限（含租户 admin）；审计日志与租户管理是平台管理员级权限，普通 admin 会得到 403，页面按区块独立展示 403 提示。
- 评测报告读取仓库内文件；部署时若只发布 `dist` 而无 `evals/reports`，接口返回空数组、评测页显示生成命令提示，不返回假数据。
- 本地运行旧服务进程需重启后才能访问新增路由；新增可观测 API 未引入 WebSocket、分页或跨实例审计聚合，后续如有需要再扩展。
