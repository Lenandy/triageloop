# tenant-management Specification

## Purpose

为核心 API 与 Web 工作台提供受平台管理员策略保护的租户运行期管理能力：查看租户摘要、幂等初始化租户并按租户重置运行期数据，同时不破坏既有租户隔离与认证模型。

## Requirements

### Requirement: 平台管理员策略与配置

系统 SHALL 通过可选 `TRIAGELOOP_PLATFORM_ADMINS`（逗号分隔 `tenantId:userId`）指定平台管理员，且主体角色 MUST 为 `admin`；未启用认证（本地默认模式）时 `default/local/admin` 自动视为平台管理员；认证启用且该变量为空时无人可管理。`tenantId` MUST 匹配既有租户 ID 规则且 `userId` 非空；非法值 MUST 抛配置错误，消息含变量名且不含 Token/密钥。非平台管理员调用租户管理 API MUST 返回 403，未认证 MUST 401。

#### Scenario: 本地模式默认可管理，非管理员被拒绝

- **WHEN** 未启用认证的本地模式请求 `GET /tenants`，或认证启用时 `viewer`/未列入平台管理员的 `agent`/`admin` 请求
- **THEN** 本地模式返回 200 与租户列表；后者返回 403 且不执行创建/重置

#### Scenario: 非法平台管理员配置快速失败

- **WHEN** `TRIAGELOOP_PLATFORM_ADMINS` 含非法 tenantId、缺少 userId、重复分隔符或非法格式
- **THEN** 创建配置时抛配置错误，消息包含 `TRIAGELOOP_PLATFORM_ADMINS` 且不泄露其他环境变量值

### Requirement: 租户列表与幂等初始化

`GET /tenants` SHALL 返回已知租户摘要数组，至少包含默认租户、已有租户目录、静态 Token 配置的租户与当前 principal 所在租户（去重并按 tenantId 排序）；摘要字段为 `tenantId`、`isDefault`、`isCurrent`、`initialized`、`storageKind`（`json` 或 `sqlite`）与 `ticketCount`（未初始化时为 0）。`POST /tenants` SHALL 校验 body `{tenantId}`，非法 tenantId MUST 返回 400；合法 tenantId 首次初始化并写入 seed，重复调用 MUST 幂等成功且不覆盖已有数据，返回该租户摘要。

#### Scenario: 列出并初始化新租户

- **WHEN** 平台管理员先请求 `GET /tenants`，再 `POST /tenants` 创建合法新租户 `acme`
- **THEN** 列表包含默认与已配置/已有租户，`acme` 初始未初始化且 `ticketCount=0`；创建返回 201 摘要，`initialized=true` 且包含 seed 工单数；再次创建立即返回成功且不重置已有工单

#### Scenario: 非法 tenantId 被拒绝

- **WHEN** `POST /tenants` 传入 `../escape`、空字符串或 `a/b`
- **THEN** 返回 400 且不创建任何目录/文件

### Requirement: 按租户重置运行期并刷新缓存

`POST /tenants/:tenantId/reset` SHALL 仅重置指定租户的运行期目录（默认租户对应 base 运行期目录，其他租户对应 `<runtimeDir>/tenants/<tenantId>`），恢复 seed 工单/沙箱并清空审批与暂停运行；默认保留该租户 runs，body `{includeRuns:true}` 时清空 runs；重置 MUST NOT 影响其他租户目录，并 MUST 使该租户运行时缓存失效/重建，返回重置后的摘要。非法 tenantId MUST 返回 400，不存在的未初始化租户重置后应可按 seed 初始化或以 404 拒绝且不得影响其他租户。

#### Scenario: 重置单个租户不波及其他租户

- **WHEN** 平台管理员先在 acme 与 beta 创建/修改工单，再 `POST /tenants/acme/reset`（默认或 `includeRuns:true`）
- **THEN** acme 回到 seed 工单且审批/暂停清空，runs 按 includeRuns 保留或清空；beta 数据保持不变；返回摘要与重置后列表一致

### Requirement: 租户管理操作审计

系统 SHALL 将平台管理员的租户创建与重置请求写入既有审计日志，动作分别为 `tenant.create` 与 `tenant.reset`，记录方法、不含 query 的路径、状态码、耗时与可得的主体信息；MUST NOT 记录请求 body 中的敏感信息或任何 Token。失败/403 请求不得产生成功动作记录（可按既有 401/403/429 规则记录认证/权限/限流动作）。

#### Scenario: 租户操作写入审计

- **WHEN** 平台管理员成功创建或重置租户
- **THEN** 审计 JSONL 出现对应 `tenant.create`/`tenant.reset` 记录，含主体角色与状态码，且不含 Token

### Requirement: Web 租户管理面板

Web 工作台 SHALL 在已登录主体角色为 `admin`（含本地模式）时提供“租户管理”入口，打开面板后调用 `GET /tenants` 展示租户摘要，并提供创建租户表单（tenantId 输入）与按租户重置操作；创建/重置成功后刷新列表，403/400/网络错误显示可读中文提示且不泄露 Token；关闭面板后现有工单/审批/SSE/Supervisor 功能不受影响。

#### Scenario: 管理员查看并初始化租户

- **WHEN** 本地模式或平台管理员在 Web 打开租户管理面板，输入新 tenantId 并创建
- **THEN** 面板显示租户列表与刷新后的新租户条目，可继续重置并看到更新后的工单数；非平台管理员操作时显示无权限提示
