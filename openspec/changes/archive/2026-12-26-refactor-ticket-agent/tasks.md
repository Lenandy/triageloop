# Tasks

## 1. Baseline and characterization

- [x] 1.1 Record the pre-refactor baseline by running `pnpm --dir server typecheck`, `pnpm --dir server test -- ticket-agent`, `pnpm --dir server test:e2e` and `pnpm --dir server check:boundaries`; verify all pass before any code move.
- [x] 1.2 Add or confirm characterization tests for existing observable trace behavior: no-approval resolve path, high-risk pause + approve + resume, reject path, repeated resume/replay at terminal/verified states, and structured-output exhaustion. Assert event types/order and selected payload fields (`approvalSkipped`, `approvalId`, `idempotencyKey`, `policyRule`, state-transition extras); verify `pnpm --dir server test -- ticket-agent` passes.

## 2. Extract recording, tool and generation collaborators

- [x] 2.1 Add `server/src/agent/run-trace-recorder.ts` with `RunTraceRecorder` (record event, state transition, finalize, trace query helpers) and focused unit tests; delegate `TicketAgent` to it without changing event payloads/order; verify `pnpm --dir server typecheck` and `pnpm --dir server test -- ticket-agent` pass.
- [x] 2.2 Add `server/src/agent/agent-tool-runner.ts` for `tool_call`/`tool_result` tracing, `tools.invoke`, and tool-summary bookkeeping, and delegate `TicketAgent.invokeTool` to it; verify `pnpm --dir server test -- ticket-agent` and `pnpm --dir server check:boundaries` pass.
- [x] 2.3 Add `server/src/agent/structured-generation.ts` for structured-output events, usage merge, `llm_call` trace and `STRUCTURED_OUTPUT_EXHAUSTED` handling, and delegate `TicketAgent.generate` to it while preserving exact event order and escalation result; verify `pnpm --dir server test -- ticket-agent-structured-output` and `pnpm --dir server typecheck` pass.

## 3. Extract approval gate, verifier and shared action flow

- [x] 3.1 Add `server/src/agent/run-approval-gate.ts` encapsulating approval request creation, ticket `awaiting_approval` update, `AwaitApproval` transition/events, paused finalize, `PausedRunSnapshot` persistence and `{ ...pausedRun, pendingApprovalId }` return; delegate the gate block in `runTicketInternal`; verify `pnpm --dir server test -- ticket-agent-approval ticket-agent-durable` passes.
- [x] 3.2 Add `server/src/agent/approved-action-verifier.ts` moving `verifyApprovedAction` strategies (`unlock_account`, `install_software`, `grant_permission`) with identical tool calls, expected/actual objects and reason strings, and add unit coverage if existing tests do not assert all three strategies; delegate `TicketAgent` to it; verify `pnpm --dir server test -- ticket-agent-approval ticket-agent-durable` passes.
- [x] 3.3 Add `server/src/agent/action-flow.ts` consolidating Act → Verify → close-ticket execution for both modes (no-approval vs approved resume) using explicit options that preserve each path's transition extras, action/verification payload fields, replay-skip guards, idempotency key and close-ticket arguments; wire both paths; verify trace-parity tests plus `pnpm --dir server test` pass.
- [x] 3.4 Slim `TicketAgent` into the public entry/lock/FSM orchestrator: move internal-only run/verification types into `server/src/agent/run-types.ts` or their owning helpers, keep `TicketAgentOptions`, `AgentRunResult`, `runTicket`, `resume` and `agent/index.ts` exports unchanged, and extract phase helpers only if needed so `ticket-agent.ts` is roughly ≤ 450 lines and `runTicketInternal` is readable in one screen/page; verify `pnpm --dir server typecheck`, `pnpm --dir server lint`, `pnpm --dir server check:boundaries` and agent/runtime/API tests pass.

## 4. Documentation

- [x] 4.1 Add `docs/adr/0023-ticket-agent-module-split.md` describing the extracted collaborators, dependency direction and preserved invariants; add a concise agent module-layout note to `README.md`; verify referenced paths/links exist.

## 5. Final verification

- [x] 5.1 Run `pnpm --dir server typecheck`, `pnpm --dir server lint`, `pnpm --dir server test`, `pnpm --dir server test:e2e`, `pnpm --dir server build`, `pnpm --dir server check:boundaries`, `pnpm --dir web typecheck`, `pnpm --dir web build`, `pnpm --dir agents typecheck`, `pnpm --dir agents test` and `openspec validate refactor-ticket-agent --strict`; verify all pass.
- [x] 5.2 Review the final diff against this design, confirm prompts/schemas/persistence/trace payloads/API/CLI/web/agents are unchanged, and ensure unrelated pre-existing uncommitted files are not modified by this change; verify `git status --short` shows only expected refactor and OpenSpec files plus the pre-existing unrelated changes.

## Workflow follow-up

- Review all uncommitted changes (`git status --short`, `git diff`) before committing; stage only this change's files plus the pre-existing changes the user explicitly chooses to include — do not sweep unrelated diagram/OIDC/module edits into the refactor commit.
- Commit the verified refactor, archive `refactor-ticket-agent` with `skip_specs: true`, push to the remote branch, and verify CI.
