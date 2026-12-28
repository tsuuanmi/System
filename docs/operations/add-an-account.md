---
summary: How to give Workers a Claude Code or Codex login of their own, see how it stands, and renew it
related: ["[[docs/operations/sign-in-an-account]]", "[[docs/operations/send-a-login]]", "[[docs/operations/give-an-account-work]]", "[[docs/operations/add-a-muse-account]]", "[[packages/runtime/README]]"]
---
# Add an Account

An Account is one login that Workers use. When one is out of quota, a step moves on to the next. When every one is over its ceiling or resting, the Work waits for the first that is [back within the hour](../../packages/work/docs/routing.md#wait-for-an-account); `system work show --work <id>` says which and until when.

Claude Code Workers run on your own login until the `claude-code` row lists an Account; from then on that login is not used. Codex Workers never use your own `~/.codex`: without an Account there is none.

[Sign in an Account](sign-in-an-account.md) has the order of steps for every kind of login and who does each. From a checkout, write `pnpm --silent system` for `system`.

**Numbers.** A number belongs to one login of one person, for good: a renewed login keeps its number and credential name, and a new Account takes the next number never used. To rest an Account, take it out of `cordis.patch.yml` and keep its number.

## A Claude Code Account

With the sandbox on a Mac, follow [the section below](#claude-code-for-the-sandbox-on-macos) instead.

1. **Get the token.** The operator runs `claude setup-token` in a terminal of their own, signed in to that login. A Coordinator never runs it: its output is recorded. The token lasts one year, is printed in the terminal and saved nowhere ([authentication](https://code.claude.com/docs/en/authentication), read 2026-12-23).
2. **Store it**, [sent from the operator's computer](send-a-login.md), in `.credentials.yaml` in the Host home, readable by you alone (`chmod 600`), under a name you choose:

   ```yaml
   version: 1
   refs:
     CLAUDE_CODE_OAUTH_TOKEN_2: <the token>
   ```

3. **List it** in `cordis.patch.yml`, with the model of each tier it offers:

   ```yaml
   - id: claude-code
     config:
       accounts:
         - ref: claude-code/2
           tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
           models: { economy: haiku, standard: sonnet, frontier: opus }
   ```

   A further Account is one more entry under the same `accounts:`. A second `- id: claude-code` replaces the `config` of the first, and with it the Accounts listed there.

4. **[Look](#look).**

### Claude Code for the sandbox on macOS

With `sandbox: true` on macOS, any command could read a token in the environment of the CLI, so an Account has no `tokenRef`. The operator signs in into the Account's directory, over SSH (`ssh -t <host>`, from the Mac itself `ssh -t localhost`): in a session of the desktop the CLI puts the login in the Keychain ([authentication](https://code.claude.com/docs/en/authentication)).

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/claude-code/2"
CLAUDE_CONFIG_DIR="$home/accounts/claude-code/2" claude auth login
ls -l "$home/accounts/claude-code/2/.credentials.json"
```

The last line must show the file with mode `-rw-------`. Without it the login went to the Keychain, and the Account shows `signed-out`. Then list the Account with its `ref` and `models`, without `tokenRef`.

## A Codex Account

A Codex login is a directory: the CLI signs in into the one that `CODEX_HOME` names and keeps refreshing the `auth.json` there.

1. **Allow device code login** in the ChatGPT security settings, or have the workspace administrator do it ([Codex authentication](https://learn.chatgpt.com/docs/auth), read 2026-12-23).
2. **Sign in.** The operator runs this on the Host's machine, for example through `ssh -t <host>`:

   ```sh
   home=${SYSTEM_HOME:-~/.system}
   mkdir -p -m 700 "$home" "$home/accounts/codex/1"
   CODEX_HOME="$home/accounts/codex/1" codex login --device-auth
   ```

3. **List it** in `cordis.patch.yml`:

   ```yaml
   - id: codex
     config:
       accounts:
         - ref: codex/1
           models: { economy: <model>, standard: <model>, frontier: <model> }
   ```

4. **[Look](#look).** `worker list` shows a `five_hour` and a `seven_day` window, with the share used and when each resets.

**Use each login in one place.** The refresh token changes when the CLI renews it, so a copy of `auth.json` elsewhere stops working once the Host has used the Account. A Coordinator that shares the login [links the file](connect-codex.md#share-the-login-of-an-account) instead.

## Look

The running Host applies an added, changed or removed Account within a few seconds, without interrupting an Attempt. When an edit does not show, `settings.reason` of `system host status` says why.

`system worker list` names each Worker, what it offers, the share used of each quota window and its state:

| State | Means |
| --- | --- |
| `headroom` | It takes steps |
| `blind` | Not asked yet. Whether its login works shows at its first step at the latest |
| `over` | Over the quota ceiling, until a time |
| `resting` | It was overloaded, and waits |
| `signed-out` | [Sign in again](#renew-a-login) |
| `paused` | Its provider [blocked another Account](../../packages/work/docs/accounts.md#when-a-provider-blocks-an-account) |

`work submit --tier economy` asks for a tier. Without one a `development` Work gets `frontier` where an Account offers it, and any other Work `standard`. [Routing](../../packages/work/docs/routing.md) says how a step finds its Worker, and [`runtime`](../../packages/runtime/docs/settings.md#an-account-of-either-row) has the fields, those of [`codex`](../../packages/runtime/docs/codex.md) too.

A new Account takes the steps of a change only. [Choose what else it takes](give-an-account-work.md).

## Keep a part for yourself

Give the Account its own `quotaCeilingPercent`. With 50 it gets no new step once a reading shows half of any window used, while the others go on to the ceiling of the `work` row. What you use shows at the next reading, and an Attempt that runs goes on, so the share used can pass the ceiling.

## Take one out

Removing the last Account of the `claude-code` row puts its Worker back on your own login.

**An Attempt that ran on an Account when its Host was killed is settled only while the settings list that Account.** Without it the Work stays `running` and keeps its Slot, and `unconfirmed` in `system host status` names the Attempt. Put the Account back, and the Host settles it. The same holds for one on your own login once the row lists Accounts, unless one of them is `claude-code/1`: take them out until it is settled.

## Renew a login

Store the new token or cookie under the same credential name, or sign in again into the same directory. An Account without a mark, or marked `signed-out`, uses it from its next step. The exception for Claude Code on your own login, how long another mark stays and how to clear it sooner are in the [host README](../../packages/host/docs/settings.md#what-applies-when).
