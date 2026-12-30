---
summary: How to have the Antigravity CLI write the synthesis of a research, what is sent to the vendor, and what stays open
covers: [packages/runtime/src/antigravity.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/failures]]"]
---
# Antigravity

Part of [runtime](../README.md). The row registers one Worker, for the step [`research.synthesis`](../../work/docs/research.md) alone, through the CLI `agy` on the operator's own login. System does not send, copy or change that login: it reads the file only to keep its value out of what it stores and publishes. A Host has the row only when [its own settings](../../host/README.md) add it.

## Set it up

1. Sign in with `agy login --no-browser`.
2. Make a root of its own, once and outside any Attempt:

   ```sh
   sudo install -d -m 700 -o "$(id -un)" -g "$(id -gn)" /var/lib/system-antigravity
   ```

3. Add the row:

   ```yaml
   - insert:
       - id: antigravity
         name: '@system/runtime/antigravity'
         config:
           root: /var/lib/system-antigravity
           accounts:
             - { ref: antigravity/1, model: gemini-4-neon-high }
   ```

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `agy` | The CLI |
| `timeoutMinutes` | `60` | As for [the other rows](settings.md#both-rows) |
| `root` | required with an Account | [Below](#the-root) |
| `accounts` | `[]` | At most one, on Linux only. The [vendor](https://antigravity.google/docs/faq/) forbids the use of its token in other software and the pooling of Accounts |
| `accounts[].ref` | required | `antigravity/<number>` |
| `accounts[].model` | required | `--model`. It also says which quota counts |
| `accounts[].standby` | `false` | It takes the step only when no regular Worker is left |
| `accounts[].quotaCeilingPercent` | that of the `work` row | As for [the other rows](settings.md#an-account-of-either-row) |

## The root

**No command of another Worker may be able to write it, or a directory above it.** An Attempt fails with a root that lies in a git repository, or that every user can write, itself or a directory above it, as in `/tmp`. **The row does not see the rest**: keep it out of every path that another row lists in `allowWrite` or as `commandHome`, and out of a directory that a group or an access list may write.

## One run

- **The CLI starts in an empty directory, and its settings refuse** commands, reading, writing, URLs and MCP tools. It takes no paid credits.
- **The prompt goes to the vendor**: the instructions of the step, the Task, and the texts and evidence that the step reads. The row does not send the Memory of the Project, but a report that repeats a part of it is sent as it is.
- **The answer is the text**, in no structured result. An empty one fails, and so does a turn with a refused action, which the reason names.
- A prompt of more than 190,000 bytes is refused as `too-long`, a step that makes a change or reads a repository with a reason.
- **An overload, and a login that expired or was revoked, look like any other failure.** A quota reading spends no turn.

## What stays open

- **The operator's own hooks and MCP servers of the CLI**, in `~/.gemini/config`, start in a run too, outside its sandbox and whatever the settings refuse.
- **The conversations** that the CLI keeps in the operator's home, with the prompt and the text. System does not remove them.
- **An answer that says it could not do the step** counts as its text.
- **Perhaps the operator's own allow rules and personal skills**, beside the settings of the run. Not tried.
- A web search that the model asks of the service, and a subagent that it starts in the same session.
