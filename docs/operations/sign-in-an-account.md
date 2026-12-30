---
summary: How to sign an Account in, send and store its login unseen, and when to stop
---
# Sign in an Account

The operator signs in. No login value is ever shown, typed on a command line or put in a chat.

| Kind | How to sign in | Count of step 3 |
| --- | --- | --- |
| Claude Code | [A token](add-an-account.md#a-claude-code-account) | `wc -c <` |
| Codex | [On the Host's machine](add-an-account.md#a-codex-account) | Not sent |
| Antigravity | [Its CLI](connect-a-coordinator.md#sign-in-to-the-antigravity-cli), no Account | Not sent |
| ChatGPT | [Copy its login](../../packages/website/docs/sign-in.md#copy-a-login) | `grep -c cf_clearance` |
| Gemini | The same | `grep -c __Secure-1PSID` |
| Muse | The same, for [its Account](add-an-account.md#a-muse-account) | `grep -c hatch_sess` |

## A website Account again

With the setting `logins` of the dashboard, the operator does it alone: open the Account that says "Sign-in needed", paste the new login and press Check. [The page](../../packages/ui/docs/store-a-login.md) asks the website, compares and stores, and leaves no file to delete. The steps below are for a new Account, another kind, or a dashboard without it.

## Steps

1. **Which Account.** The Coordinator asks the kind, new or again, the [number](add-an-account.md) and the email, and says what the kind needs first.
2. **Sign in.** The operator does it: a website in a private window of its own, a CLI in their own terminal.
3. **Send** a token or website login. Where the Host home is a Git repository, its [`.gitignore`](keep-the-host-home-in-git.md) must ignore `accounts/`: `git check-ignore accounts/x` in the Host home prints the path. The operator copies the value and runs this on their computer, here for Muse Account 2:

   ```sh
   N=2; ssh <host> "mkdir -p -m 700 ~/.system/accounts; rm -f ~/.system/accounts/muse$N-login.txt"
   pbpaste | ssh <host> "umask 077; cat > ~/.system/accounts/muse$N-login.txt; grep -c hatch_sess ~/.system/accounts/muse$N-login.txt"
   ```

   For another Host home, change its path. It prints only the count: `1`, or with `wc` the length. On Linux, `wl-paste` stands for `pbpaste`.
4. **One login, one Account.** [The dashboard](../../packages/ui/docs/store-a-login.md) compares a website login by itself, but not with an Account of the same `cookiesRef`, nor with one that has no email in the settings, never said whose login it holds and does not answer now. Else the Coordinator asks the operator which login it is.
5. **[Store it](#store-a-sent-login)**, or decide not to. **Then delete the file at once**: `rm ~/.system/accounts/muse2-login.txt`.
6. **List** a new Account, and [look](add-an-account.md#look); for a website also at `system account list`.

## Store a sent login

On the Host's machine, with [Node 24 on `PATH`](install.md#with-one-command), and the file and the credential name in the first line. **Nothing else may write `.credentials.yaml` while it runs**, or one of the two writes is lost. A client that may not read that file leaves this to the operator.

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

It keeps the other entries, and prints the name and no value.

## Stop and tell the operator

- The count is `0`: the wrong value, or none, arrived.
- Another Account holds the login: say which number, and do not store it.
- The login is refused, or the Account is still `signed-out` after storing.
- A step needs something that is missing: device code login not enabled, a command not installed, a file your permissions deny.
- A login value was pasted into the chat or printed: name it, do not repeat it, and ask the operator to end that session and sign in again.

## Your own Claude Code login

Your sessions and `claude remote-control` use it, and stop when it ends. **It has two end dates, and using it extends neither**: sign in again before the earlier one. `claude auth status` prints `loginExpiresAt`, and your email: keep the output out of anything public. Renew it with `claude auth login`; a token of `claude setup-token` cannot serve Remote Control. A Worker on it that is marked `signed-out` stays so until its rest ends or the Host restarts.
