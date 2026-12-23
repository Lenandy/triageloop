# Proposal

## Why

核心 API 已有可选的按租户目录隔离运行期，但没有任何租户概览/初始化/重置入口，运维只能手工删目录或调 CLI；在认证、安全基线与 OIDC 登录完成后，需要补齐受控的租户管理 API 与 Web 管理界面。

## What Changes

- **平台管理员策略**：新增可选环境变量 `TRIAGELOOP_PLATFORM_ADMINS`（逗号分隔 `tenantId:userId`，需平台管理员角色为 `admin`）；未配置认证的本地默认模式（`default/local`）自动视为平台管理员；认证启用且列表为空时无人可管理；非法配置快速失败且不回显敏感值。
- **租户管理 API（`/tenants*`，受 AuthGuard/RateLimitGuard 保护，仅平台管理员可用，否则 403）**：
  - `GET /tenants`：列出已知租户（默认租户、已有租户目录、静态 Token 配置租户、当前 principal 租户）的摘要 `{ tenantId, isDefault, isCurrent, initialized, storageKind, ticketCount }`；
  - `POST /tenants`：按 `tenantId`（既有 `TENANT_ID_PATTERN` 校验）幂等初始化/加载租户；首次自动 seed；非法 tenantId 400；返回摘要；
  - `POST /tenants/:tenantId/reset`：重置指定租户运行期数据（默认保留 runs，`includeRuns=true` 清空 runs），并刷新该租户运行时缓存，返回新摘要；
  - 租户创建/重置动作写入既有审计日志（`tenant.create`/`tenant.reset`），不记录密钥。
- **Web 租户管理界面**：认证管理员（含本地模式）在顶部看到“租户管理”入口，打开面板可查看租户列表、初始化新租户、重置租户数据（失败/403 显示中文提示）；不影响现有工单/审批/SSE/Supervisor 功能。
- **共享能力调整**：`TenantRuntimeRegistry` 增加按租户重置并重建运行时（回落回调式重置，保持核心不依赖 infra）；`AuthConfig` 暴露已配置租户列表；`infra/reset-runtime` 增加仅重置单个运行期目录的辅助函数；`AuditAction` 扩展租户动作。
- **非目标**：跨租户数据读取（除摘要计数外不暴露其他租户工单内容）、租户配额/计费、自动 Token 签发、租户管理审计查询 UI、多实例共享。

## Capabilities

### New Capabilities

- `tenant-management`：平台管理员受控的租户列表/初始化/重置 API 与 Web 管理面板。

### Modified Capabilities

（无；既有 `auth-multi-tenant` 的数据隔离与角色语义保持不变，管理接口仅返回摘要并受平台管理员校验。）

## Impact

- 代码：`server/src/tenants/**`（新增平台管理员配置、租户管理服务）、`server/src/api/tenants.controller.ts`（新增）、`server/src/runtime/tenant-runtime-registry.ts`、`server/src/infra/reset-runtime.ts`、`server/src/auth/auth-config.ts`、`server/src/security/security.middleware.ts`（审计动作）、`server/src/app.module.ts`、`web/src/lib/api.ts`、新增 `web/src/components/TenantManagementPanel.tsx`、`web/src/App.tsx`。
- 配置/文档：本地 gitignored `.env.example` 增加 `TRIAGELOOP_PLATFORM_ADMINS` 说明（通知用户手动填写，不提交 `.env`）；新增 ADR 0020、README、OCR 记录、理解关与 OpenSpec 主规格；无新增依赖。
