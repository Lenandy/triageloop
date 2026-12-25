# Proposal

## Why

The NestJS application layer has grown into one large `AppModule` that registers every controller, provider factory, auth/OIDC dependency, security provider and read-only insights service in one place. Tenant-aware controllers also repeat the same runtime resolution and error-mapping wrappers, and several factories read paths or storage settings independently. This makes the application layer harder to navigate and change without touching unrelated features.

## What Changes

- Split the NestJS composition root into feature modules under `server/src/modules/`: `SecurityModule`, `AuthModule`, `RuntimeModule`, `TenantModule`, `InsightsModule` and `ApiModule`.
- Keep `AppModule` as a thin root that imports feature modules and owns only `AppController` / `AppService`.
- Add a `RUNTIME_SETTINGS` provider in `RuntimeModule` so runtime/seed/docs paths and storage kind are resolved once and reused by runtime, tenant and insights wiring.
- Extract tenant-aware runtime resolution into an injectable `TenantRuntimeResolver` used by ticket, approval, run and overview controllers.
- Add a global `ApiExceptionFilter` that maps domain errors to the existing HTTP errors, while keeping explicit `run_error` handling in SSE streams.
- Keep `configureHttpSecurity` in `main.ts`, keep all core modules framework-independent, and keep every public API path, status code, response shape, prompt, persistence schema and ticket-agent behavior unchanged.
- Document the NestJS module layout in an ADR and update the reading guide.

This is a pure application-layer refactor: no externally observable behavior or spec-level requirement changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This change opts out of spec deltas with `skip_specs: true` because it only reorganizes NestJS adapter/composition code without changing behavior.

## Impact

- Affected code: `server/src/app.module.ts`, new `server/src/modules/*`, `server/src/api/*` controllers and a new resolver/filter, a small number of API tests that mount controllers directly.
- Unchanged: `agent`, `tools`, `rag`, `llm`, `approvals`, `runs`, `tickets`, `runtime` core contracts/behavior, persistence formats, prompts, API routes/status codes/response shapes, auth/security semantics, dependencies.
- Documentation: new ADR 0022, README module notes and OpenSpec archive record.
