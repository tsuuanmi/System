---
summary: How to give Workers a login of their own, store it unseen, choose its steps, see how it stands and renew it
related: ["[[packages/website/docs/sign-in]]"]
---
# Add an Account

<<<<<<< HEAD
**No login value is ever shown, typed on a command line or put in a chat.**
=======
An Account is one login of Workers. When it is out of quota, a step goes to the next, or waits. Follow [Sign in an Account](sign-in-an-account.md).
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc

An Account is one login of one person, and has its number for good: a renewed login keeps its number and credential name, a new Account takes the next number never used. It is an entry under the one `accounts:` of `cordis.patch.yml`: a second patch of the row replaces the first.

## Steps

The operator can [renew a website login on the dashboard](../../packages/ui/docs/store-a-login.md) alone. Otherwise:

1. The Coordinator asks kind, number and email.
2. The operator signs in: [Claude Code](#a-claude-code-account), [Codex](#a-codex-account), or a website, [Muse](#a-muse-account) too, in [a private window of its own](../../packages/website/docs/sign-in.md#copy-a-login).
3. The operator copies the value and sends it from their computer, here for Muse Account 2 (`wl-paste` on Linux). In a Host home under Git, `git check-ignore accounts/x` must first print the path.

   ```sh
   N=2; ssh <host> "mkdir -p -m 700 ~/.system/accounts; rm -f ~/.system/accounts/muse$N-login.txt"
   pbpaste | ssh <host> "umask 077; cat > ~/.system/accounts/muse$N-login.txt; grep -c hatch_sess ~/.system/accounts/muse$N-login.txt"
   ```

   `0` means that the wrong value arrived. For ChatGPT count `cf_clearance`, for Gemini `__Secure-1PSID`; a token by `wc -c <`.
4. **One login, one Account.** The Coordinator [compares](../../packages/website/docs/sign-in.md#two-accounts-with-one-login), or asks whose login it is. One that another Account holds is not stored.
5. [Store it](#store-a-sent-login), or not. **Then delete the file at once.**
6. List a new Account, and [look](#look).

**Stop and tell the operator** when a login is refused or an Account stays `signed-out`. When a login value was pasted into the chat or printed, do not repeat it, and ask them to end that session and sign in again.

### Store a sent login

On the Host's machine, with [Node 24 on `PATH`](install.md#with-one-command), and the file and credential name in the first line. **Nothing else may write `.credentials.yaml` while it runs.** A client that may not read it leaves this to the operator.

```sh
node - ~/.system/accounts/muse2-login.txt MUSE_WEBSITE_COOKIES_2 <<'EOF'
const fs = require('node:fs'), path = require('node:path')
const [file, name] = process.argv.slice(2)
const home = process.env.SYSTEM_HOME || path.join(require('node:os').homedir(), '.system')
const { parseDocument } = require(require.resolve('yaml', { paths: [path.join(home, 'current/packages/host')] }))
const value = fs.readFileSync(file, 'utf8').replace(/[\r\n]+/g, '').trim().replace(/^cookie:\s*/i, '')
if (!name || !value) throw new Error('give a login file that is not empty and a credential name')
const target = path.join(home, '.credentials.yaml')
const doc = parseDocument(fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : 'version: 1\nrefs: {}\n')
if (doc.errors.length) { console.error(target + ' is not valid YAML; nothing was changed'); process.exit(1) }
const replaced = doc.hasIn(['refs', name])
if (doc.get('refs')?.items?.length === 0) doc.get('refs').flow = false
doc.setIn(['refs', name], value)
const beside = target + '.' + process.pid
fs.writeFileSync(beside, doc.toString({ lineWidth: 0 }), { mode: 0o600, flag: 'wx' })
fs.chmodSync(beside, 0o600)
fs.renameSync(beside, target)
console.log((replaced ? 'replaced ' : 'added ') + name)
EOF
```

## Choose which steps it takes

An Account takes only the steps that its `capabilities` name, by default `develop.implement` for a coding agent, `brainstorm.idea` for a website, on Gemini also `brainstorm.synthesis`. Name all, the default too: `capabilities: [develop.implement, review.finding]`.

- `review.finding`: on two Accounts, or one that never writes. Without it a `development` Work with `pullRequest` is refused.
- `brainstorm.idea`, `brainstorm.synthesis`; `research.investigate`, `research.synthesis`: [research](ask-for-research.md).
- `investigate.report`: a question about a repository. `operations.report`.

## Look

The Host applies an edit within seconds; else `settings.reason` of `system host status` says why. `system worker list` names the state of each Worker: `headroom` and `blind`, without a reading of its quota, take steps; `over` and `resting` wait until a time; `signed-out` [needs a login](#renew-a-login); `paused` follows a [block of another Account](../../packages/work/docs/accounts.md#when-a-provider-blocks-an-account).

<<<<<<< HEAD
`quotaCeilingPercent` keeps a part for yourself ([all fields](../../packages/runtime/docs/settings.md#an-account-of-either-row)).
=======
| State | Means |
| --- | --- |
| `headroom` | It takes steps |
| `blind` | No reading of its quota holds: not asked yet, asked without an answer that tells it, or the last one has no window that still counts. It takes steps |
| `over`, `resting` | Over the quota ceiling, or overloaded, until a time |
| `signed-out` | [Sign in again](#renew-a-login) |
| `paused` | Its Provider [blocked another Account](../../packages/work/docs/routing.md#who-may-take-a-step) |

`models` names the model of each tier it offers. Without `--tier` a `development` Work asks for `frontier` where an Account offers it, any other for `standard`. Until you add `capabilities`, a coding-agent Account takes only the steps of a change, and a website Account only `brainstorm.idea`, on Gemini also `brainstorm.synthesis`. [All fields](../../packages/runtime/docs/settings.md#an-account-of-either-row).

## Keep a part for yourself

Give the Account its own `quotaCeilingPercent`; the default is that of the `work` row. It gets no new step once a reading shows that share of any window used; a running Attempt can pass it.
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc

## Take one out

**An Attempt that ran when its Host was killed is settled only while its Account is listed**: when `unconfirmed` in `system host status` names one, put the Account back. For one on your own login, the row must list none, or `claude-code/1`.

## Renew a login

Store the new value under the same name, or sign in into the same directory. The next step uses it, unless the Account has [another mark than `signed-out`](../../packages/host/docs/settings.md#marks-of-an-account).

## A Claude Code Account

The operator runs `claude setup-token` in a terminal. **A Coordinator never runs it: its output is recorded.** The token lasts one year.

```yaml
- id: claude-code
  config:
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        models: { economy: haiku, standard: sonnet, frontier: opus }
```

### Claude Code for the sandbox on macOS

There any command could read a token in the environment, so list the Account without `tokenRef`. The operator signs in over SSH (from the Mac itself `ssh -t localhost`), or the login goes to the Keychain:

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/claude-code/2"
CLAUDE_CONFIG_DIR="$home/accounts/claude-code/2" claude auth login
ls -l "$home/accounts/claude-code/2/.credentials.json"    # must show -rw-------
```

## A Codex Account

Allow device code login in the ChatGPT security settings, run this on the Host's machine, and list `ref: codex/1` with its `models` in the row `codex`:

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/codex/1"
CODEX_HOME="$home/accounts/codex/1" codex login --device-auth
```

**Use each login in one place**: the CLI renews it, so a copy of `auth.json` stops working. A Coordinator [links the file](connect-codex.md#share-the-login-of-an-account).

## A Muse Account

**Use an Account with no connected apps.** [Muse](../../packages/website/docs/muse.md) can act on them, and a Task's text reaches it. As the Host's user, `uv tool install muse-cli` ([0.3.35](https://github.com/nikships/muse-cli) or later). List its full path:

```yaml
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/me/.local/bin/muse-cli
```
