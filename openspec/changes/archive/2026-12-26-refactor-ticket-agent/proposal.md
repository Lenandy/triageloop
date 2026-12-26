# Proposal

## Why

`server/src/agent/ticket-agent.ts` has grown to ~1,250 lines in a single `TicketAgent` class. `runTicketInternal` alone is ~440 lines and mixes state-machine orchestration, LLM structured-output retries, tool execution, approval gate persistence, verification, and trace recording. The normal (no-approval) Act → Verify → close path and the approved resume path are implemented twice and can drift independently, making behavior changes risky and review hard.

The core behavior is already covered by focused tests (`ticket-agent*.spec.ts`) and the agent is independent of NestJS, so this is a good time to split responsibilities without changing observable behavior.

## What Changes

- Extract trace recording / state transition / finalize / trace-query helpers from `TicketAgent` into a dedicated `RunTraceRecorder` collaborator.
- Extract tool invocation (tool_call/tool_result trace events + tool summary bookkeeping) into a dedicated tool runner.
- Extract structured LLM generation (validation/repair events, usage merge, `llm_call`, structured-output exhaustion escalation) into a dedicated generation helper.
- Extract approval-gate pause logic (create `ApprovalRequest`, update ticket to `awaiting_approval`, record events, finalize paused run, persist `PausedRunSnapshot`) into a cohesive approval-gate helper.
- Extract approved-action verification strategies (`unlock_account`, `install_software`, `grant_permission`) into a dedicated verifier.
- Consolidate the duplicated Act → Verify → close-ticket flow used by the no-approval path and the approved-resume path behind shared helpers, while explicitly preserving each path's existing trace payloads, replay-skip rules, idempotency keys, and state-transition extras.
- Keep `TicketAgent` as the public entry point and state-machine orchestrator with unchanged constructor options, `runTicket`, `resume`, exported types and index exports.
- Add ADR 0023 documenting the agent module split and update reading notes.
- No change to prompts, schemas, persistence formats, API routes/responses, lock semantics, tool behavior, decision policy, citation validation, trace event order/payloads, or approval semantics.

This is a pure internal refactor: no externally observable behavior or spec-level requirement changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This change opts out of spec deltas with `skip_specs: true` because it only reorganizes the ticket-agent implementation without changing behavior.

## Impact

- Affected code: `server/src/agent/ticket-agent.ts` plus new files under `server/src/agent/`; possible barrel export updates in `server/src/agent/index.ts` that preserve the existing public surface.
- Tests: existing agent, runtime, API and e2e suites must pass unchanged; add characterization tests only where trace-sequence coverage is missing.
- Unchanged: prompts, Zod schemas, persistence files/formats, trace event types/order/payloads, approval/idempotency/replay semantics, HTTP API, CLI, web, agents, dependencies.
- Documentation: new ADR 0023 and a short README note on the agent module layout.
