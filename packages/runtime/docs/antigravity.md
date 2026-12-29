---
summary: How to set up reviews by the Antigravity CLI, which Account and root it takes, and what a run can reach
covers: [packages/runtime/src/antigravity.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/failures]]"]
---
# Antigravity

Part of [runtime](../README.md). The row registers one Worker, for the step `review.finding` alone, through the CLI `agy` on the operator's own login. System does not send, copy or change that login: it reads the file only to keep its value out of what it stores and publishes. A Host has the row only when [its own settings](../../host/README.md) add it.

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
| `accounts[].standby` | `false` | It takes a review only when no regular Worker is left |
| `accounts[].quotaCeilingPercent` | that of the `work` row | As for [the other rows](settings.md#an-account-of-either-row) |

**Choose a `gemini-...` model where the review must come from another model.** To [routing](../../work/docs/routing.md) `antigravity` is a provider of its own, whatever model it runs.

## The root

**No command of another Worker may be able to write it, or a directory above it.** An Attempt fails with a root in the home, `/srv`, a git repository or a directory that every user can write, such as `/tmp`. **The row does not see the rest**: keep it out of every path that another row lists in `allowWrite` or as `commandHome`, and out of a directory that a group or an access list may write.

## One run

- **The CLI starts in an empty directory beside the checkout.** It runs the hooks and MCP servers that `.agents` of its workspace names outside its sandbox, whatever the settings deny: in the checkout, those of the change under review with the operator's rights.
- **An action that the settings refuse ends the turn, and the review is lost.** The prompt says what they refuse. One of more than 190,000 bytes is refused as `too-long`.
- **An overload, and a login that expired or was revoked, look like any other failure.** A quota reading spends no turn.

## What a run can reach

Closed, for tools and commands:

- **Reads** of the home, the Host homes, [every login](confinement.md#the-logins-that-are-hidden) and each entry of `/` that is not the system's own.
- **Writes** anywhere but in `TMPDIR` of the Attempt, the checkout included.
- **The network** for commands, tools that open a URL and MCP servers; and **paid credits**.

Open:

- **The operator's own hooks and MCP servers of the CLI**, in `~/.gemini/config`, start in a review too, outside the sandbox.
- **The conversations** that the CLI keeps in the operator's home. System does not remove them, so what a review read stays there.
- **Reads of `/etc`, `/run` and `/var`**, so of a repository or secret there, and of what others leave readable in `/var/tmp`.
- **Perhaps the machine's sockets** in `/run`, a [way out of the sandbox](sockets-and-temporary-directories.md), and the operator's personal skills. Not tried.
- **Perhaps the operator's own allow rules**, beside those of the run. Not tried.
- A web search that the model asks of the service, and a subagent that it starts in the same session.
