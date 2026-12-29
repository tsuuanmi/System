---
summary: Copy a website login for the Host, see which email it belongs to, and find one that two Accounts share
covers: [packages/website/src/secrets.ts]
related: ["[[docs/operations/sign-in-an-account]]", "[[packages/website/docs/settings]]"]
---
# Sign in

Part of [website](../README.md). The whole order of work: [Sign in an Account](../../../docs/operations/sign-in-an-account.md). System never signs in, and writes no login back.

## Copy a login

1. Close every private window: open ones share a session, which can give the login of another Account. Open one and sign in there with one account only.
2. Copy the value. A Cookie header is copied complete, without the prefix `Cookie:`.

   | Website | What to copy |
   | --- | --- |
   | Gemini | The Cookie header of a request to `gemini.google.com` |
   | ChatGPT | The Cookie header, and the User-Agent of the same browser for `userAgent` |
   | Muse | The Cookie header of a request to `muse.ai` ([setup](../../../docs/operations/add-an-account.md#a-muse-account)) |
   | DeepSeek | In the page's local storage: the `value` inside the JSON of `userToken` |
   | Kimi | In the page's local storage: `refresh_token` |

3. Close the window at once, **without signing out**: signing out ends the session that the Host was given. Only then go on to the next Account.
4. [Send it to the Host's machine](../../../docs/operations/sign-in-an-account.md#steps) and store it under the name in `cookiesRef` or `tokenRef`, keeping the others. It is kept in `.credentials.yaml` in the Host home, a secret that only its owner may read (`chmod 600`).
5. Run `system account list`.

Nothing renews a session; one can end within hours. When an Attempt is `signed-out`, sign in with the email that `account list` names, replace the value under the same name and keep the `ref`. No restart is needed.

## See whose login it is

`system account list` (MCP: `account_list`) asks each website anew, without a turn, and shows the declared email and the one the website says. It warns of two Accounts with one login, which adds no quota, of an email other than the declared one, and of an Account that is signed out.

- DeepSeek masks the email, so its warning is a likely duplicate, not a certain one.
- Kimi and Muse are not asked: the state is `unknown`, and only a declared `email` is compared.
- No answer within 20 seconds, or a [machine](other-machine.md) that is away, gives `unknown`.

An email is a personal detail: it is only in the settings and in this answer, never in the reason or log of an Attempt, which can be published.

## Two Accounts with one login

Do not keep a login that another Account holds. For Kimi no check is known: the operator says which login it is.

For Muse, `muse-cli status` prints a `vm_id`, one for each person whatever cookies the login has. This program prints a short hash of it for the sent login file and each stored login you name. Equal hashes are one person: a new login must match none, a renewed one only its own number.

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

## What is redacted

From the prompt and every recorded string:

- the whole credential, and each cookie value of 20 characters or more. **A shorter one is not redacted**: it is taken for a setting;
- what the turn learned, such as an access token;
- the value, of 20 characters or more, of a JSON field named `token`, `…_token` or `…Token`.

The Host withholds the credential and the same cookie values from what it publishes.
