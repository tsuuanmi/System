---
summary: When a repair goes on in the CLI session of the Attempt that wrote the change, and when it starts from the Task
related: ["[[packages/work/README]]", "[[packages/runtime/docs/what-a-worker-is-told]]", "[[packages/runtime/docs/accounts-and-quota]]"]
---
# Go on in a session

Part of [runtime](../README.md). Code: `goOnOrStart` in the source of each row. A repair that [goes back to the login that wrote the change](../../work/docs/repairs.md) goes on in its session, so the Worker has what it read and decided before.

The session is forked: the earlier one stays as it was. The sandbox and the settings are those of any Attempt.

**It starts from the Task and the whole record** when the login does not keep the session, when the CLI says that it cannot go on in it, and [on another machine](other-machines.md) than that of the session. A run that fails in the session for another reason fails the Attempt.

## Claude Code

It uses `--resume` with `--fork-session`. How long sessions are kept is [`sessionDays`](settings.md#only-an-account-of-claude-code).

## Codex

It runs `codex exec ... fork <id>`. The Worker writes the ID to `sessions/system/<hash of the Attempt ID>` in `home` once the CLI has ended.

- **Every Attempt first deletes the files under `sessions` of its `home` that did not change for 30 days.** A `home` that a person also works in loses that person's old sessions. A `sessions` that is a link is not cleaned.
- With the sandbox off, commands can read a kept session.
