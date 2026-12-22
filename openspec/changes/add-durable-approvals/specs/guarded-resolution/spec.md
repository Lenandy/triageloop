# Spec Delta

## ADDED Requirements

### Requirement: 审批参数修改与幂等执行

审批人 SHALL 可以在批准高风险动作时修改动作参数（`modifiedArgs`），系统 MUST 将修改后的参数保存为审批记录的 `args`（保留 `originalArgs` 并标记 `modified=true`），恢复执行、注册表审批匹配与结果验证 MUST 以批准记录中的 `args` 为准；拒绝决定 MUST NOT 接受参数修改。高风险动作执行 MUST 携带确定性 `idempotencyKey`（runId + approvalId + tool），重复调用同一动作 MUST NOT 产生重复副作用。

#### Scenario: 批准时修改参数并按新参数执行

- **WHEN** 暂停的 `install_software` 审批被批准并提交 `modifiedArgs.softwareId=SW-OTHER`
- **THEN** 审批记录 `args` 为修改后的参数、`originalArgs` 保留原值、`modified=true`；恢复后安装的是 `SW-OTHER`，验证通过并关闭工单

#### Scenario: 拒绝时不能修改参数

- **WHEN** 审批决定为 `rejected` 且提交非空 `modifiedArgs`
- **THEN** `ApprovalService.decide` 返回 `INVALID_INPUT` 错误，审批保持 pending，不产生副作用

#### Scenario: 工具重复调用不重复副作用

- **WHEN** 使用同一审批记录与 `idempotencyKey` 对 `install_software` 或 `grant_permission` 执行两次
- **THEN** 两次均成功返回幂等结果（第二次 `alreadyInstalled`/`alreadyGranted` 为 true），沙箱中软件/权限仅出现一次
