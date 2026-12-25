# Design

## Context

See `proposal.md` for motivation. The server is already a NestJS 12 modular monolith, and `server/src/app.module.ts` currently contains all controllers and providers (about 200 lines). Core boundaries are enforced by `server/scripts/check-boundaries.mjs`: top-level `agent`/`tools`/`rag`/`llm`/`approvals`/`runs`/`tickets`/`runtime`/`concurrency` modules may not import NestJS, infra, cli or app code. Any NestJS module files must therefore live outside those core directories.

## Goals / Non-Goals

**Goals:**

- Make module ownership and dependency direction explicit in the NestJS adapter layer.
- Remove duplicated tenant runtime resolution and controller-level error mapping.
- Resolve runtime paths/storage settings once through one provider.
- Preserve all existing API, auth, security, persistence and core agent behavior.
- Keep the change reviewable and verifiable with the existing server test suite, e2e test, boundary check and build.

**Non-Goals:**

- Do not rewrite the ticket agent state machine, tools, RAG, LLM or runtime core.
- Do not add ORM, CQRS, microservices, new dependencies or new runtime features.
- Do not move `configureHttpSecurity` into a Nest module/middleware; its CORS, preflight and SSE header ordering stays in `main.ts`.
- Do not change prompts, payload schemas, storage formats, API routes, status codes or response bodies.
- Do not implement unrelated frontend cleanup or diagram regeneration in this change.

## Decisions

1. **Feature modules live in `server/src/modules/`.**
   - `SecurityModule` provides and exports `SECURITY_CONFIG`, `AUDIT_LOG`, `RateLimitGuard`.
   - `AuthModule` provides and exports `AUTH_CONFIG`, `OIDC_CONFIG`, `OIDC_SESSION_STORE`, `OIDC_SERVICE`.
   - `RuntimeModule` provides and exports `RUNTIME_SETTINGS` and `TICKET_RUNTIME_SERVICE`.
   - `TenantModule` imports `RuntimeModule` + `AuthModule`, provides/exports `TENANT_ADMIN_CONFIG` and `TENANT_MANAGEMENT_SERVICE`.
   - `InsightsModule` imports `RuntimeModule` + `AuthModule`, provides/exports evaluation report, knowledge and system info services.
   - `ApiModule` imports the feature modules, registers all HTTP controllers, `AuthGuard`, `TenantRuntimeResolver` and the global `ApiExceptionFilter` via `APP_FILTER`.
   - Alternative considered: co-locating `*.module.ts` in `runtime/`/`auth/`/etc. Rejected because `runtime` is a core directory that must not import NestJS and the scattered layout makes dependency direction less obvious.

2. **Centralize runtime settings in one provider.**
   - `RUNTIME_SETTINGS` captures `env`, `projectRoot`, `runtimeDir`, `seedDir`, `docsDir` and `storageKind` using existing `infra` helpers.
   - Runtime, tenant and insights factories consume that provider instead of recalculating paths and store kind independently.
   - Alternative considered: adding `@nestjs/config`. Rejected to avoid a new dependency and keep the existing explicit env-based configuration style.

3. **Replace repeated controller try/catch with a global exception filter.**
   - `ApiExceptionFilter` converts domain errors via the existing `toHttpException` mapping and returns the same Nest-style JSON error body.
   - Controllers call runtime operations directly without `executeRuntimeCall`; the SSE ticket stream keeps its explicit catch so failures after headers are sent still become `run_error` events.
   - Tests that mount controllers without `AppModule` register the same filter so their HTTP error assertions remain meaningful.
   - Alternative considered: keeping `executeRuntimeCall` in every method. Rejected because it scatters transport mapping across controllers and obscures business flow.

4. **Extract tenant runtime resolution into `TenantRuntimeResolver`.**
   - The resolver injects `TICKET_RUNTIME_SERVICE` and resolves the current request tenant via `getRequestTenantId`.
   - It lives in `api/` and is provided by `ApiModule`; this keeps the dependency direction `modules -> api -> core` and avoids a module-cycle in the boundary graph.

5. **Keep core framework-independent.**
   - Only adapter/composition files import `@nestjs/*`. `check:boundaries` remains the guard and must report no cycles or forbidden core imports.

## Risks / Trade-offs

- [Global filter changes error handling path] -> Use the existing `toHttpException` mapping verbatim, register the filter in direct-controller tests, and verify all existing error-status tests plus the full suite.
- [Nest provider scope/guard resolution changes] -> Keep provider tokens unchanged, import the owning feature module where a provider is used, and verify with e2e and unit tests that mount `AppModule`.
- [Async `KNOWLEDGE_SERVICE` initialization timing] -> Keep the same async factory semantics in `InsightsModule`; Nest resolves async providers during application bootstrap as before.
- [Runtime path settings become stale if env changes after boot] -> Values were already read at module construction; tests that mutate `process.env` create a fresh testing module, matching existing behavior.

## Migration Plan

1. Add feature modules and move provider registrations out of `AppModule`.
2. Add `TenantRuntimeResolver` and update tenant-aware controllers.
3. Add `ApiExceptionFilter`, update controllers and direct-controller test apps.
4. Run typecheck, lint, unit tests, e2e tests, `check:boundaries`, build and `openspec validate --strict`.
5. Review the diff with OCR delegation, update review/gate records, commit, archive the change and sync no spec deltas (`skip_specs: true`).
6. Rollback is a normal revert of the refactor commit; no data migration is involved.

## Open Questions

None.
