---
summary: When a repair goes on in the CLI session of the Attempt that wrote the change, and when it starts from the Task
related: ["[[packages/work/README]]", "[[packages/runtime/docs/what-a-worker-is-told]]", "[[packages/runtime/docs/accounts-and-quota]]"]
---
# Go on in a session

Part of [runtime](../README.md). Code: `goOnOrStart` in `src/claude-code.ts` and `src/codex.ts`. Only a repair that [goes back to the login that wrote the change](../../work/README.md#repairs-and-publication-safety) goes on in its session. The Worker then has what it read and decided before.

The session is forked: the earlier one stays as it was. The worktree has another path. The prompt says so, names the commit the Worker left, and asks it to check each finding before it acts on it. The sandbox and the settings are those of any Attempt.

**It starts from the Task and the whole record** when the login does not keep the session, and when the CLI says that it cannot go on in it, before any model was asked. The log tells of the second. A run that fails in the session for another reason fails the Attempt.

A session stays on the machine of its Attempt, so a repair [on another one](other-machines.md) starts from the Task.

## Claude Code

The session is named by a hash of the Attempt ID (`--session-id`) and gone on in with `--resume` and `--fork-session`. It is not gone on in when its last `cost-state` line cannot be read: what this Attempt used could not be told then.

Four real repairs in sessions of 54,000 to 115,000 tokens within the hour (2.1.354, 2026-12-23) cost 0.20 to 0.44 USD, against 0.25 to 0.58 from the Task. Reading such a session again after the hour cost 0.22 to 0.40 USD by itself; a repair goes on in it all the same.

## Codex

It runs `codex exec ... fork <id>`; `resume` would write in the earlier session.

- The CLI chooses the ID of a session. The Worker writes it to `sessions/system/<hash of the Attempt ID>` in `home` once the CLI has ended. An Attempt whose Host was killed meanwhile, or whose long output lost its start, has no such file.
- The token figures are absent when those of the earlier session cannot be read, or when more than one turn completed in the fork.
- **Every Attempt first deletes the files under `sessions` of its `home` that did not change for 30 days.** A `home` that a person also works in loses that person's old sessions. No link is followed, so a `sessions` that is a link is not cleaned.
- With the sandbox on, commands cannot read a kept session; with it off they can.

Not known: how much of the earlier session a fork reads from the provider's cache, so what it saves. No real Account was tried.
