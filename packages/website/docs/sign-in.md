---
summary: Copy a website login for the Host, see which email it belongs to, and find one that two Accounts share
covers: [packages/website/src/secrets.ts]
related: ["[[docs/operations/sign-in-an-account]]", "[[docs/operations/setup]]", "[[packages/website/docs/settings]]"]
---
# Sign in

Part of [website](../README.md). Code: `src/secrets.ts`. The whole order of work is in [Sign in an Account](../../../docs/operations/sign-in-an-account.md). You sign in yourself in a browser; System never does, and it writes no login back.

## Copy a login

Private windows of one browser that are open together share one session, so a second sign-in can give the login of the first (seen 2026-12-23). For every website:

1. Close every private window, open one and sign in there with one account only.
2. Copy the value:

   | Website | What to copy |
   | --- | --- |
   | Gemini | The complete Cookie header of a request to `gemini.google.com` |
   | ChatGPT | The complete Cookie header, and the User-Agent of the same browser for `userAgent`: `cf_clearance` is bound to it |
   | Muse | The complete Cookie header of a request to `muse.ai` ([setup](../../../docs/operations/setup.md#a-muse-account)) |
   | DeepSeek | From the local storage of the page: the `value` inside the JSON of the entry `userToken` |
   | Kimi | From the local storage of the page: the entry `refresh_token` |

   A Cookie header is copied without the prefix `Cookie:`, and complete, since a website may need more than the login cookies AGX names for Google: `__Secure-1PSID`, `__Secure-3PSID`, `__Secure-1PSIDTS` and `__Secure-1PSIDCC`. In the developer tools, local storage is under Application or Storage; that path was not tried.
3. Close the window at once, **without signing out**: signing out ends the session that the Host was given. Only then go on to the next Account.
4. [Send it to the Host's machine](../../../docs/operations/setup.md#send-a-login-to-the-hosts-machine), which shows it to nobody. It is kept in `.credentials.yaml` in the Host home, readable only by its owner (`chmod 600`). Keep the other credentials in that file:

   ```yaml
   version: 1
   refs:
     GEMINI_WEBSITE_COOKIES_1: '<the Cookie header value copied from the browser>'
     DEEPSEEK_WEBSITE_TOKEN_1: '<the token>'
   ```

5. Run `system account list`.

The name is the one in `cookiesRef` or `tokenRef`; further Accounts take `_2`, `_3`. To sign in again, use the email that `account list` names, replace the value under the same name and keep the `ref`. Every Attempt reads the login anew, so no restart is needed. That file and the browser's login files are secrets.

## How long it lasts

It is not known. A copied Google login can end within hours, as Muse logins have: Google replaces the cookie `__Secure-1PSIDTS` while a browser has the session open. With a second Google login in the browser, the header can hold another Account than the one on screen. A Kimi token was valid for 90 days on 2026-12-21. Nothing renews a session. When an Attempt is `signed-out`, copy a fresh login.

## See whose login it is

`system account list` (MCP: `account_list`) shows for each website Account the declared email, the email the website says, and whether it is signed in. It asks anew each time, without a turn, and stores nothing. It warns when:

- two Accounts of one provider hold the same login, which adds no quota;
- an Account is signed in as another email than the declared one;
- an Account is signed out. It then names the email to sign in with, or those already taken.

| Row | Where the email comes from |
| --- | --- |
| Gemini | The signed-in page. A page that names no email is signed out |
| ChatGPT | The session call. An access token past its `exp` is signed out |
| DeepSeek | `GET /api/v0/users/current`, masked (`ab****yz@example.org`). It matches every email it fits, so a warning is a likely duplicate, not a certain one |
| Kimi, Muse | Not asked: the state is `unknown`, and only a declared `email` is compared |

No answer within 20 seconds, or a [machine](other-machine.md) that is away, gives `unknown`. An email is a personal detail: it is only in the settings and in this answer, never in the reason or log of an Attempt, which can be published.

## Two Accounts with one login

A login that another Account holds is not kept; the operator is told which number holds it. `account list` finds it for Gemini, ChatGPT and DeepSeek once the Account is listed. For Kimi no check is known, and Claude Code and Codex are not asked: the operator says which login it is.

For Muse, `muse-cli status` (0.3.35) prints a `vm_id`, one for each person whatever cookies the login has. This program runs it for the sent login file and for each stored login you name, each in a temporary home, and prints a short hash, never the value. Equal hashes are one person: a new login must match none, a renewed one only its own number.

```sh
node - ~/.system/accounts/muse2-login.txt MUSE_WEBSITE_COOKIES_1 <<'EOF'
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const [file, ...names] = process.argv.slice(2)
const home = process.env.SYSTEM_HOME || path.join(os.homedir(), '.system')
const { parse } = require(require.resolve('yaml', { paths: [path.join(home, 'current/packages/host')] }))
let refs
try { refs = parse(fs.readFileSync(path.join(home, '.credentials.yaml'), 'utf8')).refs }
catch { console.error('.credentials.yaml could not be read'); process.exit(1) }
const sent = fs.readFileSync(file, 'utf8').replace(/[\r\n]+/g, '').trim().replace(/^cookie:\s*/i, '')
for (const [name, cookie] of [['new', sent], ...names.map(name => [name, refs[name]])]) {
  if (!cookie) { console.log(name + ': no login'); continue }
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-check-'))
  try {
    fs.mkdirSync(path.join(own, '.config/muse-cli'), { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(own, '.config/muse-cli/cookies.txt'), cookie + '\n', { mode: 0o600 })
    const ran = require('node:child_process').spawnSync(path.join(os.homedir(), '.local/bin/muse-cli'), ['status'],
      { encoding: 'utf8', timeout: 60000, env: { HOME: own, PATH: process.env.PATH, LANG: 'C.UTF-8', MUSE_NO_UPDATE_CHECK: '1' } })
    let id
    try { id = JSON.parse(ran.stdout).vm_id } catch {}
    console.log(name + ': ' + (id ? require('node:crypto').createHash('sha256').update(String(id)).digest('hex').slice(0, 8)
      : (ran.stdout + ran.stderr).includes('api/session -> 401') ? 'refused (api/session -> 401)' : 'no vm_id, exit ' + ran.status))
  } finally { fs.rmSync(own, { recursive: true, force: true }) }
}
EOF
```

It was run only against a stand-in of `muse-cli`. The same comparison by hand found one such pair on 2026-12-23.

## What is redacted

From the prompt and every recorded string, also from what a website echoes:

- the whole Cookie header or token, and each cookie value of 20 characters or more, with and without its double quotes;
- what the turn learned, such as an access token;
- the value, of 20 characters or more, of a JSON field named `token`, `…_token` or `…Token`, because the streams carry such tokens. An answer that writes such a field is redacted too.

A shorter value is a setting such as `true`, and redacting it would corrupt the answer. The Worker's `secrets()` gives the Host the credential and the same cookie values, to withhold from what it publishes. It never throws; a login that cannot be read gives none.
