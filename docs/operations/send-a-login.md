---
summary: How to bring a token or cookie from the operator's computer into .credentials.yaml without showing it
related: ["[[docs/operations/sign-in-an-account]]", "[[docs/operations/add-an-account]]", "[[docs/operations/add-a-muse-account]]", "[[packages/website/README]]"]
---
# Send a login to the Host's machine

For a Claude Code token or a website login, which are copied in a terminal or a browser of the operator's own computer. The value is never shown, typed on a command line or pasted into a chat.

First see that the [`.gitignore` of the Host home](keep-the-host-home-in-git.md) has the line `/accounts/`, where that home is a Git repository. The file waits in `accounts/`, which the sandbox, where it is on, hides from Workers and Checks.

1. **Send it.** The operator copies the value, then runs this in a terminal of that computer. For Muse Account 2:

   ```sh
   N=2; ssh <host> "mkdir -p -m 700 ~/.system/accounts; rm -f ~/.system/accounts/muse$N-login.txt"
   pbpaste | ssh <host> "umask 077; cat > ~/.system/accounts/muse$N-login.txt; grep -c hatch_sess ~/.system/accounts/muse$N-login.txt"
   ```

   The last command prints only a count: `1` says that a value of the right kind arrived. The first line removes an old file, because `umask` does not change the mode of one that is there. For another Host home, put its path for `~/.system`.

   | Kind | Instead of `grep -c hatch_sess` |
   | --- | --- |
   | Gemini | `grep -c __Secure-1PSID` |
   | ChatGPT | `grep -c cf_clearance` |
   | Claude Code, DeepSeek, Kimi | `wc -c <`, which counts the length: a bare token has no name |

   On Linux, `wl-paste` or `xclip -selection clipboard -o` stands for `pbpaste`. Not tried: that, the first line, and the counts for ChatGPT, Claude Code, DeepSeek and Kimi.

2. **Store it**, on the Host's machine, with the file and the credential name in the first line. Copy the block without the list's indentation, or the shell waits for its `EOF`:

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
   // A parse error quotes the line it is on, which can hold a login: it is not printed.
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

   It worked when it prints `added` or `replaced` and the name. It takes off a leading `Cookie:` and the line ends, changes that one entry, keeps the others and the comments, and replaces `.credentials.yaml` by a file of mode 600. It prints no value.

   - **Nothing else may write `.credentials.yaml` while it runs**: it reads the whole file and replaces it, so one of two writes would be lost.
   - It uses the `yaml` package of the [installed release](install.md) and [a Node 24 on `PATH`](install.md#with-one-command). Set `SYSTEM_HOME` for another Host home.
   - A client whose permissions deny `.credentials.yaml`, such as the [Codex profile](connect-codex.md), leaves this step to the operator.

3. **Delete the file**, `rm ~/.system/accounts/muse2-login.txt`, as soon as step 2 has printed its line, or when you decide not to store the login. Do not wait for an Attempt: a login that is refused later is sent again.

A count of `0` says that the wrong value, or none, arrived: [stop and tell the operator](sign-in-an-account.md#stop-and-tell-the-operator).
