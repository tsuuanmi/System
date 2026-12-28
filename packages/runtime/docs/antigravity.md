---
summary: How to set up reviews by the Antigravity CLI, which Account and root it takes, and what a run can reach
covers: [packages/runtime/src/antigravity.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/failures]]"]
---
# Antigravity

Part of [runtime](../README.md). Code: `src/antigravity.ts`. The row registers one Worker for the step `review.finding` and nothing else, through the unmodified CLI `agy` on the operator's own login. A change step fails and starts no process. The Profile does not name the row: a Host has it only when [its own settings](../../host/README.md) add it.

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
| `root` | required with an Account | Where Attempt directories go: below |
| `accounts` | `[]` | At most one. The [vendor's FAQ](https://antigravity.google/docs/faq/) allows another harness to run the unmodified CLI without a terminal, and forbids the use of its token in other software and the pooling of several Accounts |
| `accounts[].ref` | required | `antigravity/<number>` |
| `accounts[].model` | required | `--model`. It also says which quota counts |
| `accounts[].standby` | `false` | `true`: it takes a review only when no regular Worker is left |
| `accounts[].quotaCeilingPercent` | that of the `work` row | The percent used, 1 to 100, from which it takes no step |

Any other field is refused: the capability, the sandbox and the use of paid credits are no settings. An Account is refused on another system than Linux, because the sandbox was tried only there. A [scratch Host](../../host/README.md) turns the row off when its Account was not asked for.

**Choose a `gemini-...` model where the review must come from another model.** To [routing](../../work/docs/routing.md) `antigravity` is a provider of its own, whatever model it runs, so a Claude model reached this way may be the one that wrote the change.

## The root

**No command of another Worker may be able to write it, or a directory above it.**

- **The row checks** each Attempt before anything is made, and fails it with what is in the way: a root in a directory that every user can write (`/tmp`, `/var/tmp`), in a path that the sandbox hides (the home, `/srv`), or in a git repository. A link is judged by the place it leads to.
- **You keep** it out of every path that another row lists in `allowWrite` or as `commandHome`, and out of a directory that a group or an access list may write: the row sees neither.

## One run

```text
agy --model <model> --settings <file> --sandbox --input-format stream-json --output-format stream-json
  --json-schema <file> --disable-slash-commands --no-server
```

- The checkout is a repository of its own: the base commit with its history, no remote, and nothing that names the repository it came from.
- **The CLI starts in an empty directory beside the checkout.** It runs the [hooks](https://antigravity.google/docs/cli/hooks/) and [MCP servers](https://antigravity.google/docs/mcp/) that `.agents` of its workspace names outside its sandbox, whatever the settings deny. In the checkout it would run commands of the change under review with the operator's rights. So the prompt names the checkout as the place to work in, and says to read its `AGENTS.md`.
- **An action that the settings refuse ends the turn, and the review is lost.** The prompt ends with what they refuse. How often a model tries one all the same is not known.
- An Attempt fails with a reason when the CLI refused an action, reports another status than `SUCCESS`, ends without a `result` or with another exit status than 0, or gives no object of the schema, and when the model says `blocked`.
- A prompt over 190,000 bytes is refused as `too-long` before a process starts: the CLI cuts one over about 191,500 bytes and tells only the model.
- The output tokens include the thinking. The CLI is kept from updating itself.

## Login and quota

The CLI refreshes its own login, `~/.gemini/antigravity-cli/antigravity-oauth-token`. Without the file an Attempt and a quota reading are `signed-out`, and the CLI is not started. System does not send, copy or change it. It reads it only for the [publication check](accounts-and-quota.md#the-publication-check), without `expiry` and `writer_id`.

`agy usage --json` gives `five_hour` and `seven_day` for at most 20 seconds and spends no turn. The `gemini-...` models are one group, all others the second. What cannot be read is nothing.

The words of a used-up quota are not known. So after an Attempt that failed in the CLI, and was not stopped, the quota is read: with nothing left in a window the Attempt is out of quota. **An overload, and a login that expired or was revoked, look like any other failure.**

## What a run can reach

Closed, for tools and commands:

- **Reads** of the home, the Host homes, [every login](confinement.md#the-logins-that-are-hidden) and each entry of `/` that is not the system's own, so `/home`, `/root`, `/tmp` and `/srv` too.
- **Writes** anywhere but in `TMPDIR` of the Attempt, the checkout included.
- **The network** for commands, tools that open a URL, and calls to MCP servers.
- **Paid credits**.

Open:

- **The operator's own customizations of the CLI.** Hooks and MCP servers named in `~/.gemini/config/hooks.json` and `~/.gemini/config/mcp_config.json` start in a review too, outside the sandbox. Only calls to an MCP server are refused.
- **The operator's personal skills, perhaps**: [an update of the Host links skills](../../host/docs/update.md) in the home, and nothing turns them off. If the CLI offers them, opening one may be a refused read that ends the turn. Not tried.
- **A web search** that the model asks of the service, and **a subagent** in the same session.
- **The conversations** that the CLI keeps in the operator's home. System does not remove them, so what a review read stays there.
- **Reads of the system's directories**, `/etc`, `/run` and `/var` among them: without `/etc` the CLI has no TLS roots. A repository or secret under `/var` can be read, also what others leave readable in `/var/tmp`.
- **The machine's sockets, perhaps**: `/run`, with those of Docker and the session, is not hidden. If a command can connect to one, it can [act outside the sandbox](sockets-and-temporary-directories.md). Not tried.

[What was tried](tried-with-the-real-clis.md#antigravity) was tried by hand. Try it again when the version of the CLI changes: the tests use a stand-in.
