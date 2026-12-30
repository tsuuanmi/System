---
summary: What a Muse Account may have connected, where its login is kept, and what the row needs
covers: [packages/website/src/providers/muse/index.ts]
---
# Muse

The row reaches [muse.ai](https://muse.ai/) through [muse-cli](https://github.com/nikships/muse-cli). [Install it](../../../docs/operations/add-an-account.md#a-muse-account).

**Muse acts on the apps that the Account has connected. An Account for System has none.**

A turn cut before its side chat was deleted can leave that chat on the Account.

## Two Accounts with one login

`muse-cli status` prints a `vm_id`, one for each person whatever cookies the login has. This prints a short hash of it for the sent login file and each stored login you name, and no login. **Equal hashes are one person**: a new login must match none, a renewed one only its own number. The [dashboard](../../ui/docs/store-a-login.md) compares by itself.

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

## The private home

`system-muse-*` in the [Host home](../../host/docs/host-home.md), readable by the Host's user alone, holds the login.

After a killed Host, the next one ends the Attempt's processes, then removes its homes in the Host home and in its temporary directory (`TMPDIR`, else `/tmp`), where older releases make them. **Remove by hand** a home in a temporary directory that this Host does not use, and one in the Host home when an older release settled the Attempt.

## The text is not on a command line

Every user of a machine can read command lines, and `muse-cli` takes the text only as an argument. So the row runs its script through a launcher that reads the text from stdin. The `command` must therefore be a readable, executable Python script whose first line names the interpreter, such as `#!/usr/bin/env python3`. A shell wrapper or a compiled program fails as `overloaded` before anything is started.

## The longest text

A text over 64,511 bytes is `too-long` before anything is started. All but printable ASCII counts escaped, as in JSON: `é` takes 6, a quote, a backslash or a newline 2.
