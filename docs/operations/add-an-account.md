---
summary: How to give Workers a login of their own, see how it stands and renew it
---
# Add an Account

An Account is one login of Workers. When it is out of quota, a step goes to the next, or [waits](../../packages/work/docs/routing.md#wait-for-an-account). Follow [Sign in an Account](sign-in-an-account.md).

**Numbers.** A number belongs to one login of one person, for good: a renewed login keeps its number and credential name, and a new Account takes the next number never used.

**One patch a row.** A further Account is one more entry under the same `accounts:` of `cordis.patch.yml`. A second patch of the row replaces the first and its Accounts.

## Look

The Host applies an edit within seconds, without interrupting an Attempt; else `settings.reason` of `system host status` says why. `system worker list` names each Worker, the share used of each quota window and its state:

| State | Means |
| --- | --- |
| `headroom` | It takes steps |
| `blind` | No reading of its quota holds: not asked yet, asked without an answer that tells it, or the last one has no window that still counts. It takes steps |
| `over`, `resting` | Over the quota ceiling, or overloaded, until a time |
| `signed-out` | [Sign in again](#renew-a-login) |
| `paused` | Its Provider [blocked another Account](../../packages/work/docs/accounts.md#when-a-provider-blocks-an-account) |

`models` names the model of each tier it offers. Without `--tier` a `development` Work asks for `frontier` where an Account offers it, any other for `standard`. Until you add `capabilities`, a coding-agent Account takes only the steps of a change, and a website Account only `brainstorm.idea`, on Gemini also `brainstorm.synthesis`. [All fields](../../packages/runtime/docs/settings.md#an-account-of-either-row).

## Keep a part for yourself

Give the Account its own `quotaCeilingPercent`; the default is that of the `work` row. It gets no new step once a reading shows that share of any window used; a running Attempt can pass it.

## Take one out

Take it out of `cordis.patch.yml` and keep its number. **An Attempt that ran when its Host was killed is settled only while its Account is listed.** Without it the Work keeps its Slot, and `unconfirmed` in `system host status` names the Attempt: put the Account back.

## Renew a login

Store the new value under the same credential name, or sign in again into the same directory. The next step uses it, unless the Account has [another mark than `signed-out`](../../packages/host/docs/settings.md#marks-of-an-account).

## A Claude Code Account

While the row lists no Account, its Worker runs on your own login. An Attempt that a killed Host left on it is settled only while the row lists none, or `claude-code/1`.

The operator runs `claude setup-token` in a terminal of their own. **A Coordinator never runs it: its output is recorded.** The token lasts one year. List it by its credential name:

```yaml
- id: claude-code
  config:
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        models: { economy: haiku, standard: sonnet, frontier: opus }
```

### Claude Code for the sandbox on macOS

There any command could read a token in the environment of the CLI, so list the Account without `tokenRef`. The operator signs in over SSH (from the Mac itself `ssh -t localhost`), or the login goes to the Keychain:

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/claude-code/2"
CLAUDE_CONFIG_DIR="$home/accounts/claude-code/2" claude auth login
ls -l "$home/accounts/claude-code/2/.credentials.json"    # must show -rw-------
```

## A Codex Account

Your own `~/.codex` is never used. Allow device code login in the ChatGPT security settings. Then the operator runs this on the Host's machine:

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/codex/1"
CODEX_HOME="$home/accounts/codex/1" codex login --device-auth
```

List it in the row `codex` with `ref: codex/1` and its `models`.

**Use each login in one place.** The CLI renews it, so a copy of `auth.json` stops working. A Coordinator [links the file](connect-codex.md#share-the-login-of-an-account).

## A Muse Account

**Use an Account with no connected apps.** [Muse](../../packages/website/docs/muse.md) can act on the apps it has connected (mail, calendars, payments), and a Task's text reaches it.

Install [muse-cli](https://github.com/nikships/muse-cli) 0.3.35 or later as the Host's user: `uv tool install muse-cli`. List it with its full path:

```yaml
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/me/.local/bin/muse-cli
```
