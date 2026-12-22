# llm-provider Specification

## Purpose

通过 Vercel AI SDK 的 OpenAI 兼容适配器接入真实模型，安全地从环境变量读取配置，将原始输出交给核心校验/修复管线，并把真实 usage、成本与模型标识纳入 RunTrace。

## Requirements

### Requirement: OpenAI 兼容模型适配器

系统 SHALL 提供实现 `LlmClient` 的 OpenAI 兼容适配器，从环境变量 `LLM_BASE_URL`、`LLM_API_KEY`（可选）、`LLM_MODEL` 读取配置，并支持按任务覆盖模型（`LLM_TRIAGE_MODEL` / `LLM_INVESTIGATE_MODEL` / `LLM_DIAGNOSE_MODEL`）。适配器 MUST 返回原始 `output: unknown` 与 `usage.source="provider"`；MUST NOT 在错误消息、日志或 RunTrace 中输出 API key；缺少必需配置时 MUST 抛出 `LlmConfigError`。

#### Scenario: 缺少模型配置时明确失败

- **WHEN** 未设置 `LLM_BASE_URL` 或 `LLM_MODEL` 时创建适配器
- **THEN** 抛出包含环境变量名提示的 `LlmConfigError`，错误消息不包含任何密钥值

#### Scenario: 模型输出解析为原始结构化数据

- **WHEN** 模型返回纯 JSON、Markdown 代码块包裹的 JSON 或前后带说明文字的 JSON
- **THEN** 适配器返回解析后的对象供核心 Zod 校验；无法解析时返回原始文本使核心校验失败并进入修复链

#### Scenario: 真实 usage 与模型标识

- **WHEN** 适配器收到模型响应并携带 token usage
- **THEN** `LlmResult.usage.source` 为 `provider`，记录服务商返回的 input/output token；若配置了每百万 token 单价则计算 `costUsd`，否则 `costUsd` 为 `null`；按任务配置的模型标识写入 `LlmResult.model`

### Requirement: 模型配置缺失时服务可启动

系统 SHALL 在未配置真实模型环境变量时仍允许 NestJS 服务启动并响应 `GET /health`；需要调用模型时 MUST 抛出 `LlmConfigError` 并由 API 映射为 503，而不是打印或伪造模型响应。

#### Scenario: 未配置模型时健康检查仍可用

- **WHEN** 未设置 `LLM_BASE_URL` 或 `LLM_MODEL` 启动应用
- **THEN** `GET /health` 返回 200；调用工单运行接口返回 503 与配置错误说明
