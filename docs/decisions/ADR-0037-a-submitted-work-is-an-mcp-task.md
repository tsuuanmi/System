---
id: ADR-0037
type: decision
status: accepted
date: 2026-12-10
summary: "When the client offers the MCP Tasks extension on a work_submit call, system mcp answers with a task whose ID is the Work ID; tasks/get reads the Work from the Host and gives its result when it ends, tasks/cancel cancels it; a thin adapter of System's own serves this until the TypeScript SDK ships a server runtime for the 2026-07-28 Tasks extension."
related: [ADR-0035, ADR-0034, ADR-0036]
---

# A submitted Work is an MCP task

Settled by the operator on 2026-12-10 (Intent `7ad9d0f09aa4`). This replaces decision 4 of
[ADR-0035](ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md).

## Context

- ADR-0035 decision 4 returned no MCP task "while no client of System follows one". Its measurement found Claude Code
  2.1.337 removing the Tasks extension from `tools/call`.
- Re-measured on 2026-12-10 with `scripts/mcp-client-probe.mjs` (ADR-0035, "Re-measured"):
  - the same version offers `io.modelcontextprotocol/tasks` on `tools/call` in an interactive terminal session;
  - it does not in `claude -p`.
- A session that must know when a Work ends runs `system work wait <id>` as a background command.
- The Tasks extension for 2026-07-28 (`tasks.extensions.modelcontextprotocol.io`, read on 2026-12-10):
  - a server answers `tools/call` with `resultType: "task"`, and its flat task fields are `taskId`, `status`,
    `createdAt`, `lastUpdatedAt` and `ttlMs`;
  - `tasks/get` returns the task, with the call's result inline once `completed`, or a JSON-RPC `error` once `failed`;
  - `tasks/cancel` is an empty acknowledgement, and the server need not stop the work;
  - an unknown task gets -32602;
  - a server must not return a task to a client that did not offer the extension on that request;
  - it must not return one before `tasks/get` for it would resolve;
  - task IDs must be unguessable.
- `@modelcontextprotocol/server` 2.5.0 has no server runtime for that extension. Its task vocabulary is the 2025
  one, marked "no SDK runtime". typescript-sdk tracks a runtime in issue #2189 and PR #2782.

## Decision

1. **`work_submit` becomes a task when the client offers Tasks.**
   - The task ID is the Work ID.
   - The Work is admitted before the answer is sent, so `tasks/get` resolves at once.
   - Every other tool, and every client that does not offer Tasks, gets today's answer.
2. **The Host's record is the task.**
   - `tasks/get` reads the Work and maps its status: running → `working`; held → `working`, with a `statusMessage`
     naming what it awaits; succeeded → `completed`, with the
     Work record as the inline result; failed → `completed` with `isError: true`; cancelled → `cancelled` (changed by
     the operator on 2026-12-10, Item mcptask-3: Claude Code showed a cancelled Work as "Task failed"). A Work's failure is
     the tool's result, not a protocol error.
   - `failed` is kept for a protocol error, such as a Host that does not answer.
   - Nothing about a task is kept in `system mcp`, so a task outlives the process, its `execve` replacement and a
     reconnect.
3. **`tasks/cancel` cancels the Work** (`work.cancel`) and acknowledges. A Work already ended is left as it is.
4. **An adapter of System's own, deleted when the SDK ships one.** It intercepts `tools/call` of `work_submit` and the
   `tasks/*` methods before the SDK's server. The code names typescript-sdk issue #2189 as the condition of its deletion.
5. **Unguessable IDs.** A Work submitted through `system mcp` without a `commandId` takes its ID from a random UUID
   (`mcp-<uuid>`, hashed), which satisfies the extension. A caller that gives its own `commandId` chooses that ID
   itself. Every caller of this server is the operator's own session, which already sees every Work ID through
   `work_list`.

## Considered

- **Keep ADR-0035 decision 4:** its condition no longer holds; System's only caller follows tasks now.
- **Wait for the SDK:** the issue has no date, and the client already uses tasks.
- **A task ID apart from the Work ID, kept by the server:** it would be lost at the `execve` replacement and at a
  reconnect, and the Work would need a second index.
- **`input_required` for a held Work's Approval:** a later decision, if needed. ADR-0036's `approval.decide` covers
  Approvals.

## Consequences

- A Claude Code session follows a submitted Work in `/tasks` and gets its result with no background command.
- `claude -p` and the Scheduled session keep today's answer.
- The adapter is code that must keep up with the extension until the SDK replaces it.
