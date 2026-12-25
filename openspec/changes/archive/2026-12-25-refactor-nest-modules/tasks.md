# Tasks

## 1. NestJS feature modules

- [x] 1.1 Create `RuntimeModule` with `RUNTIME_SETTINGS` and `TICKET_RUNTIME_SERVICE`, and verify token wiring with server typecheck.
- [x] 1.2 Create `SecurityModule` and `AuthModule` moving the existing config/OIDC/audit/rate-limit providers unchanged, and verify existing auth/security tests still pass.
- [x] 1.3 Create `TenantModule` and `InsightsModule` using the shared runtime settings and existing service factories, and verify tenant/insights unit tests still pass.
- [x] 1.4 Create `ApiModule` registering all controllers and guards, reduce `AppModule` to imports plus root controller/service, and verify `pnpm --dir server check:boundaries` reports no cycles.

## 2. Adapter cleanup

- [x] 2.1 Add `TenantRuntimeResolver` and update `TicketsController`, `ApprovalsController`, `RunsController` and `OverviewController` to use it, and verify runtime API/insights API tests pass.
- [x] 2.2 Add `ApiExceptionFilter` with `APP_FILTER`, remove controller-level `executeRuntimeCall` wrappers while keeping the SSE `run_error` catch, and update direct-controller test apps to register the filter; verify error-status tests pass.
- [x] 2.3 Confirm `main.ts` still owns `configureHttpSecurity` and core modules import no NestJS, and verify `pnpm --dir server lint` and `pnpm --dir server typecheck` pass.

## 3. Documentation

- [x] 3.1 Add ADR 0022 describing the NestJS module layout and update README/diagram reading notes for the module structure, and verify links and paths exist.

## 4. Verification and review

- [x] 4.1 Run `pnpm --dir server test`, `pnpm --dir server test:e2e`, `pnpm --dir server build`, `pnpm --dir web typecheck`, `pnpm --dir web build`, `pnpm --dir agents typecheck`, `pnpm --dir agents test`, and `openspec validate refactor-nest-modules --strict`; all must pass.
- [x] 4.2 Run OCR delegated review over the change, address any actionable findings, and record the result in `docs/ocr-review-log.md` and `docs/understanding-gates.md`.

## Workflow follow-up

- Commit the refactor after verification and review.
- Archive `refactor-nest-modules` (no spec sync because `skip_specs: true`), push to `main`, check CI, and tag the release.
