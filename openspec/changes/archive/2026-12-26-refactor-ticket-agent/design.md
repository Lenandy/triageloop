# Design

## Context

See `proposal.md` for motivation. Current constraints that shape the refactor:

- `server/src/agent/ticket-agent.ts` is ~1,250 lines. `runTicketInternal` spans ~440 lines (234–673), `verifyApprovedAction` ~130 lines (960–1090), `resumeFromSnapshot` ~155 lines (1092–1247).
- The class already relies on extracted modules (`decision-policy`, `context-builder`, `citation-validator`, `tools`, `approvals`, stores, lock). Only the orchestration remains in `ticket-agent.ts`.
- Core modules (`agent`, `tools`, `rag`, `llm`, `approvals`, `runs`, `tickets`, `runtime`, `concurrency`) are checked by `server/scripts/check-boundaries.mjs` and must remain free of NestJS/HTTP/SQLite-driver imports. New files stay under `server/src/agent/` and import only allowed core modules.
- Public consumers import from `../agent` (`agent/index.ts` does `export * from './ticket-agent'`) and compose `new TicketAgent(options)` in `composition/app-runtime.ts`; tests construct `TicketAgent` directly with in-memory stores and `FakeLlm`. Constructor options, `runTicket`, `resume`, `TicketAgentOptions` and `AgentRunResult` must remain source-compatible.
- Persisted RunTrace event types, order, payload fields, sequence numbers, `seq` numbering, trace `latencyMs`/`endedAt`, paused snapshot shape, approval decision payloads, and idempotency keys are part of observable persistence/SSE/API behavior and must not change.

## Goals / Non-Goals

**Goals:**

- Separate trace/state bookkeeping, tool invocation, structured generation, approval gate, verification, and action flow into focused collaborators under `server/src/agent/`.
- Remove duplicated Act → Verify → close-ticket logic between the no-approval path and the approved-resume path without changing either path's observable trace payloads or replay behavior.
- Keep `TicketAgent` as a readable state-machine orchestrator (target: file roughly ≤ 450 lines, `runTicketInternal` roughly ≤ 150–200 lines or delegating phases cleanly) with the exact same public API and semantics.
- Preserve all existing tests and add focused characterization tests only where trace sequences are not already locked down.

**Non-Goals:**

- Do not change prompts, schemas, state names, event types/payloads/order, decision policy, citation validation, tool registry/tools, lock keys, persistence formats, API/CLI behavior, or web/agents packages.
- Do not introduce new dependencies, generic workflow engines, dependency-injection frameworks, or per-state classes.
- Do not touch unrelated uncommitted changes in the worktree (diagram set, OIDC demo provider/script, module import).

## Decisions

1. **Extract `RunTraceRecorder` (`server/src/agent/run-trace-recorder.ts`).**
   - Owns `recordEvent` (build/validate event with `seq = events.length + 1`, `state = currentState`, push, save trace, clone+notify `onTraceEvent` with error isolation), `moveState`, `finalizeRun` (endedAt + latency rules incl. optional `startedAtMs`), and pure trace queries (`deriveCurrentState`, `traceTerminalState`, `traceHasApprovalDecision`, `traceHasSuccessfulAction`, `traceHasPassedVerification`).
   - Constructor receives `runs`, `now`, `onTraceEvent`; no tools/LLM dependency. `escalateRun`/`failPlan` remain orchestration in `TicketAgent` (they invoke the lifecycle `escalate` tool) and call the recorder for events/state/finalize.
   - Rationale: pure move, highest line reduction, no cyclic dependency. Alternative: fold into stores — rejected because latency/seq/event cloning/notification rules are agent semantics, not storage.

2. **Extract tool invocation into `AgentToolRunner` (`server/src/agent/agent-tool-runner.ts`).**
   - Owns the current `invokeTool` logic: record `tool_call` payload (incl. optional `approvalId`/`idempotencyKey`), call `tools.invoke(name, args, { phase, approval, idempotencyKey })`, record `tool_result` payload with the same optional fields, push `ToolSummary`. Depends on `RunTraceRecorder` + `tools`.
   - Rationale: removes repeated payload construction and gives one place that guarantees call/result trace pairs. Alternative: leave in `TicketAgent` — rejected because it is needed by action/verification/escalation helpers too.

3. **Extract structured generation into `StructuredGeneration` (`server/src/agent/structured-generation.ts`).**
   - Wraps the current `generate` method: creates `createStructuredOutput` with `onEvent` writing `structured_output` events, merges usage, records `llm_call`, catches `StructuredOutputError` to merge usage, record `error(STRUCTURED_OUTPUT_EXHAUSTED)`, and delegate escalation through an injected `escalate` callback or keep failure result construction in `TicketAgent`. To avoid callback cycles, the helper can return a discriminated result or accept an `onExhausted` function supplied by `TicketAgent`; behavior/order must stay identical.
   - Rationale: isolates LLM repair/telemetry concerns; alternative keep in `TicketAgent` is acceptable if cycle complexity outweighs savings, but plan targets moving it.

4. **Extract approval gate (`server/src/agent/run-approval-gate.ts`).**
   - `pauseForApproval(...)` handles the block currently at ~521–594: validate proposed args through tool `argsSchema`, build/save `ApprovalRequest` (same id factory, summary fallback `proposedAction.rationale || diagnosis.summary`), update ticket status to `awaiting_approval`, `moveState('AwaitApproval', ...)`, record `approval_requested`, finalize with `awaiting_approval`, build/save `PausedRunSnapshot` (uses finalized trace), return `{ ...pausedRun, pendingApprovalId }`.
   - Rationale: this is a self-contained persistence protocol and easy to test; alternative inlining is what makes `runTicketInternal` long.

5. **Extract verification strategies (`server/src/agent/approved-action-verifier.ts`).**
   - Pure move of `verifyApprovedAction` + `UserToolData`/`DeviceToolData`/`VerificationOutcome`/`asString`; accepts an `invokeTool` function (bound to the runner) so it can call `get_user`/`get_device` in phase `Verify` and emit the existing trace events. Exact expected/actual/reason strings and tool calls remain unchanged.
   - Rationale: isolates domain verification rules hiding behind `verifyApprovedAction`; avoids changing verification semantics.

6. **Consolidate Act → Verify → close flow (`server/src/agent/action-flow.ts`).**
   - Introduces a shared execution primitive that takes explicit options for the two existing modes instead of forcing them into identical behavior:
     - no-approval path: Act transition with `{ diagnosis, action, approvalSkipped: true, approvalSkipReason: 'no_high_risk_action' }`, `update_ticket` with derived `note`, `action_executed` payload without approval fields, Verify by re-reading ticket status `closed`, Closed transition `{ outcome: 'resolved' }`;
     - approved-resume path: replay-aware Act/Verify transitions (skip when current state matches / trace already shows passed verification), approved tool call with `approval` + `idempotencyKey = runId:approvalId:tool`, `action_executed` payload with approval/idempotency fields, `verifyApprovedAction`, verification event with `approvalId`, close via `update_ticket` with note = `snapshot.diagnosis.summary`, Closed transition with `approvalId`.
   - Shared helpers cover common state transitions, tool call/action event payload assembly, failure escalation, and close-ticket execution, while option objects keep payload extras and replay guards explicit. Do not normalize away differences (e.g., `approvalSkipped`/`approvalSkipReason`, approval ids on events, skip-if-already-recorded checks).
   - Rationale: removes copy-paste risk while preserving exact traces; alternative full unification with one branchy function is rejected because replay semantics differ.

7. **Keep phase orchestration in `TicketAgent` (optionally extract phase helpers if still large).**
   - `TicketAgent` keeps constructor validation, locks (`ticket-run:<id>` / `run-resume:<id>`), `runTicket`/`resume`, and the readable state-machine script. Triage/Investigate/Diagnose blocks may move to `run-phases.ts` helpers taking an explicit context if needed to meet the size goal, but state-transition call order and event ordering must stay visibly linear.
   - Rationale: preserves the one place where the FSM order is obvious; avoids over-fragmenting every state into classes. Alternative per-state classes rejected as over-engineering.

8. **Internal types location.**
   - Move internal-only types (`ActiveRun`, `ToolSummary` if not already, `StructuredCallOutcome`, `VerificationOutcome`, tool data shapes) into `run-types.ts` or the owning collaborator module; keep `TicketAgentOptions` and `AgentRunResult` exported from `ticket-agent.ts` so `export * from './ticket-agent'` and existing imports remain unchanged. Avoid runtime circular imports by using type-only imports.

## Risks / Trade-offs

- [Trace event order/payload drift] → Before moving logic, rely on existing `ticket-agent*.spec.ts` and add/adjust characterization assertions for event types/order/selected payloads on: no-approval resolve, high-risk pause + approve + resume, reject, repeated resume/replay, structured-output exhaustion. After each extraction run agent/runtime/API/e2e tests and compare trace snapshots.
- [Replay semantics regressions] → Keep replay guards (`traceTerminalState`, `traceHasApprovalDecision`, `traceHasSuccessfulAction`, `traceHasPassedVerification`, current-state checks) in the shared flow with explicit options; test resume at existing terminal/verified states via existing durable tests.
- [Circular dependencies between helpers] → Explicit dependency direction: `run-types` ← `run-trace-recorder` ← `agent-tool-runner`; approval gate/action flow/structured generation depend on recorder/tool runner; `TicketAgent` composes all. Verify with `check:boundaries`.
- [Larger diff and accidental behavior change] → Do mechanical extractions first (no behavior edits), each followed by typecheck + relevant tests, then consolidation; keep commits/review focused and do not touch unrelated worktree files.
- [Over-abstraction] → Limit new modules to the six named collaborators plus optional run types; no generic engine; keep FSM sequence in `TicketAgent`.

## Migration Plan

1. Establish baseline: run server tests (typecheck/lint/test/test:e2e/build/check:boundaries); identify/add trace-sequence characterization tests if gaps.
2. Extract `RunTraceRecorder` and `AgentToolRunner`; update `TicketAgent` to delegate; run agent tests.
3. Extract `StructuredGeneration`, approval gate and verification helpers; update call sites; run full agent/runtime/API tests.
4. Consolidate Act → Verify → close into shared action-flow helpers with explicit mode options; verify trace/test parity.
5. Slim `TicketAgent` orchestration (and optional phase helpers) to target size; verify public exports/imports unchanged.
6. Add ADR 0023 and README reading note.
7. Run full verification (`typecheck`, `lint`, `test`, `test:e2e`, `build`, `check:boundaries`, `openspec validate refactor-ticket-agent --strict`), review the diff including unrelated uncommitted work, commit only this change's files, archive the change, push after review.
8. Rollback: revert the refactor commit; no data migration or schema change involved.

## Open Questions

None.
