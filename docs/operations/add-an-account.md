---
summary: How to copy a login, store it unseen, choose the steps of its Account, see how it stands and whose it is, and renew it
covers: [packages/website/src/secrets.ts, packages/website/src/login.ts]
---
# Add an Account

**No login value is ever shown, typed on a command line or put in a chat.** A new one takes the next number never used, under the one `accounts:` of its row in `cordis.patch.yml`.

## Steps

1. The operator gets the login: [a website](#copy-a-website-login), [Claude Code](#a-claude-code-account) or [Codex](#a-codex-account).
2. A website login goes [on the dashboard](../../packages/ui/docs/store-a-login.md) where that is on, a new Account once listed (step 5). Else the operator sends the value from their computer, here for Muse Account 2 (`wl-paste` on Linux). For another Host home, change `~/.system` in every command. In one under Git, `git check-ignore accounts/x`, run there, must first print the path.

   ```sh
   N=2; ssh <host> "mkdir -p -m 700 ~/.system/accounts; rm -f ~/.system/accounts/muse$N-login.txt"
   pbpaste | ssh <host> "umask 077; cat > ~/.system/accounts/muse$N-login.txt; grep -c hatch_sess ~/.system/accounts/muse$N-login.txt"
   ```

   For ChatGPT count `cf_clearance`, for Gemini `__Secure-1PSID`; a token by `wc -c <`.
3. **One login, one Account:** ask whose it is, and [compare a Muse login](../../packages/website/docs/muse.md#two-accounts-with-one-login). One that another Account holds is not stored.
4. [Store it](#store-a-sent-login), or not. **Then delete the file at once**: `rm ~/.system/accounts/muse2-login.txt`.
5. List a new Account, and [look](#look).

**Stop and tell the operator** when the count is `0`, another Account holds the login, a step lacks something, a login is refused or an Account stays `signed-out`. A value pasted into the chat or printed is not repeated: ask them to end that session, then sign in again.

### Copy a website login

1. Close every private window: open ones share a session. Sign in to one account in a new one.
2. Copy the complete Cookie header of a request to `gemini.google.com`, `chatgpt.com` or `muse.ai`; for ChatGPT also the User-Agent, for `userAgent`.
3. Close the window at once, **without signing out**, which would end the session.

### Store a sent login

On the Host's machine, with [Node 24](install.md#with-one-command). The first line names the file and the credential. **Nothing else may write `.credentials.yaml` meanwhile.** A client that may not read that file leaves this to the operator.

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

Its `capabilities`: by default `develop.implement` for a coding agent, `brainstorm.idea` for a website, on Gemini also `brainstorm.synthesis`. Name all: `capabilities: [develop.implement, review.finding]`. The others are `research.investigate`, `research.synthesis`, `investigate.report` and `operations.report`.

`review.finding` goes on two Accounts, or one that never writes: without it a `development` Work with `pullRequest` is refused.

## Look

`settings.reason` of `system host status` names a refused edit.

- `system worker list`: `headroom` and `blind`, without a reading of its quota, take steps; `over` and `resting` wait until a time; `signed-out` needs a login; `paused` follows a [block of another Account](../../packages/work/docs/routing.md#who-may-take-a-step).
- `system account list` asks each website whose login it is, without a turn, and warns of two Accounts with one login and of another email than the declared one. Muse is not asked. Publish no email.

## Renew a login, or take one out

Store the new value under the same name, or sign in into the same directory. The next step uses it, except under [another mark than `signed-out`](../../packages/host/docs/settings.md#marks-of-an-account).

**An Attempt that ran when its Host was killed is settled only while its Account is listed**: when `unconfirmed` in `system host status` names one, put the Account back.

## A Claude Code Account

**Claude Code runs only on an Account that the row lists**, never on the login that you use yourself: a new machine needs one first.

The operator runs `claude setup-token`, **never a Coordinator: its output is recorded.** It lasts one year.

```yaml
- id: claude-code
  config:
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        models: { economy: haiku, standard: sonnet, frontier: opus }
```

### Claude Code for the sandbox on macOS

Any command there can read the environment: list the Account without `tokenRef`. The operator signs in over SSH (on the Mac `ssh -t localhost`), or the login goes to the Keychain:

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/claude-code/2"
CLAUDE_CONFIG_DIR="$home/accounts/claude-code/2" claude auth login
ls -l "$home/accounts/claude-code/2/.credentials.json"    # must show -rw-------
```

## A Codex Account

Allow device code login in ChatGPT's security settings, run this on the Host's machine, and list `ref: codex/1` with its `models` in the row `codex`:

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/accounts/codex/1"
CODEX_HOME="$home/accounts/codex/1" codex login --device-auth
```

**Never copy `auth.json`**: the CLI renews it, and a copy stops working. A Coordinator [links the file](connect-codex.md#share-the-login-of-an-account).

## A Muse Account

**Use an Account with no connected apps**: [Muse](../../packages/website/docs/muse.md) acts on them. Install as the Host's user: `uv tool install muse-cli` ([0.3.35](https://github.com/nikships/muse-cli) or later). List its full path:

```yaml
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/me/.local/bin/muse-cli
```
