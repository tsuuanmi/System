# Website Workers

This package gives the Profile six text Worker rows, one per provider:
[`@system/website/gemini`](src/providers/gemini/index.ts) (`gemini-website`),
[`@system/website/chatgpt`](src/providers/chatgpt/index.ts) (`chatgpt-website`),
[`@system/website/deepseek`](src/providers/deepseek/index.ts) (`deepseek-website`),
[`@system/website/kimi`](src/providers/kimi/index.ts) (`kimi-website`),
[`@system/website/muse`](src/providers/muse/index.ts) (`muse-website`) and
[`@system/website/local-model`](src/providers/local-model/index.ts) (`local-model`). Each registers one
text Worker per explicitly listed Account. An Account of the first five spends that signed-in website's
subscription or free quota, using Node's `fetch` or, for Muse, the muse-cli command. One of `local-model`
is a [server of the operator's own](#a-local-model) and spends no provider's quota; what this document says of a
website's answer or fault holds for that server's too.
The package owns website session requests and text readback. It owns no repository, CLI, browser, paid API or sign-in; it
creates no worktree. Work owns routing and Attempt records.

## Boundaries and entry points

Each provider has its folder under [`src/providers`](src/providers): `index.ts` is the
row, `protocol.ts` the parts of its web protocol that need no network, and Gemini and
ChatGPT keep their HTTP calls in `http.ts`. The rows export `GeminiConfig`,
`ChatgptConfig`, `DeepseekConfig`, `KimiConfig`, `MuseConfig` and `LocalModelConfig`. Every row is made by one factory,
[`websiteRow`](src/row.ts), which owns the Account schema, the config parser used
when the row mounts, the limit on Attempts at once, redaction and the Attempt
record; a provider supplies only its turn. [`remote.ts`](src/remote.ts) and the program
[`bin/website-machine.ts`](bin/website-machine.ts) carry a turn to [another machine](#turns-on-another-machine). Each Account implements
[`Worker`](../work/src/ports.ts), including its `secrets()` (the credential and
each cookie value of 20 characters or more, so the Host can withhold them from
anything it publishes; an unreadable credential gives none, and the call never
throws).
This is layer 2: it imports `work` for that port, and for text-step content
[`work/step-text`](../work/src/step-text.ts), and its `ssh`, `processes` and `log`. The Host loads the rows through its
Profile; this package imports no Host code.

[ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
governs Account isolation, send-once and unavailability.
[RES-0013](../../docs/research/RES-0013-website-workers.md) holds the evidence on account
risk, ChatGPT's tokens, the live runs of these rows and an earlier browser runtime.

## The rows

Each row mounts with no Accounts and registers no Worker until one is listed. An
operator's `cordis.patch.yml` replaces a row's whole config:

```yaml
- id: gemini-website
  config:
    timeoutMinutes: 15
    accounts:
      - ref: gemini-website/1
        cookiesRef: GEMINI_WEBSITE_COOKIES_1
        capabilities: [brainstorm.idea, brainstorm.synthesis]
        models: { standard: auto }
- id: chatgpt-website
  config:
    timeoutMinutes: 15
    accounts:
      - ref: chatgpt-website/1
        cookiesRef: CHATGPT_WEBSITE_COOKIES_1
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/155.0.0.0 Safari/537.36'
        capabilities: [brainstorm.idea]
        models: { standard: auto }
- id: deepseek-website
  config:
    accounts:
      - ref: deepseek-website/1
        tokenRef: DEEPSEEK_WEBSITE_TOKEN_1
        models: { standard: search, frontier: think-search }
- id: kimi-website
  config:
    accounts:
      - ref: kimi-website/1
        tokenRef: KIMI_WEBSITE_TOKEN_1
        models: { standard: k28-instant, frontier: 'k28-instant:low' }
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/<you>/.local/bin/muse-cli
- id: local-model
  config:
    accounts:
      - ref: local-model/1
        tokenRef: LOCAL_MODEL_KEY_1
        endpoint: http://127.0.0.1:8080/v1
        models: { standard: '<the name the server gives the model>' }
```

The `deepseek-website` and `kimi-website` Accounts name a `tokenRef` instead of a
`cookiesRef`: the credential is one token, described under
[DeepSeek](#deepseek) and [Kimi](#kimi).

The `chatgpt-website` Account adds one required field, `userAgent`: the browser
User-Agent its `cf_clearance` cookie is bound to. Copy the same User-Agent the
browser sent when the cookies were captured; a mismatch fails as `signed-out`.
Its `ref` is `chatgpt-website/<number>`.

| Field | Meaning and default |
| --- | --- |
| `accounts` | Accounts to register; default `[]`. References must be unique. |
| `accounts[].ref` | Stable `<row id>/<number>`, starting at 1. Never give a number to a different Account. |
| `accounts[].cookiesRef` | Gemini, ChatGPT and Muse: credential name holding the signed-in browser's complete Cookie header. Required. |
| `accounts[].command` | Muse only: the muse-cli executable, default `muse-cli` on the Host's `PATH`. |
| `accounts[].waitSeconds` | Muse only: how long one send waits for the reply, 10 to 3600, default 900, counting the time the side chat takes to finish it; the wait for the answer also ends 15 seconds before `timeoutMinutes` does, whichever is first. |
| `accounts[].settleSeconds` | Muse only: how long the side chat must stay quiet, every reply finished, before [its answer](#muse) is taken; 0 to 300, default 30. |
| `accounts[].tokenRef` | DeepSeek and Kimi: credential name holding the website's token. `local-model`: the one holding the server's key. Required. |
| `accounts[].endpoint` | `local-model` only: the address of the server's API, without `/chat/completions`, as seen from the machine that runs the turn. `http` on `127.0.0.1`, `localhost` or `[::1]`, without a login, a query or a fragment. Required. |
| `accounts[].email` | The email you sign this Account in with. Optional; it is what [`account list`](#which-login-an-account-holds) compares and what it tells you to sign in with again. |
| `accounts[].capabilities` | Default `[brainstorm.idea, brainstorm.synthesis]` on Gemini, `[findings.sort]` on `local-model`, `[brainstorm.idea]` on the other rows. |
| `accounts[].standby` | Capabilities the Account offers only as a stand-by: it takes such a step when no regular Worker is left for it ([routing](../work/README.md#routing)). Optional, on every row; for example `[research.synthesis]` on a second Account while the first lists it under `capabilities`. An Account naming one capability in both lists, its default `capabilities` included, is refused with the Account named. |
| `accounts[].models` | Tier (`economy`, `standard`, `frontier`) to a mode. Default `{ standard: <the row's default mode> }`: `auto` on Gemini, ChatGPT and Muse, `chat` on DeepSeek, `k28-instant` on Kimi. `local-model` has no default and [requires `standard`](#a-local-model). A mapped tier adds `tier.<tier>` to the capabilities. |
| `accounts[].machine` | Every row but Muse: the machine its turns run on, with `name`, `ssh`, `checkout` and `node`, all required ([Turns on another machine](#turns-on-another-machine)). Optional; without it they run in the Host. |
| `maxConcurrentAttempts` | Whole number of at least 1, default 1: how many Attempts the row's Accounts each run at once. It is the Worker's `Worker.concurrency`; a `run` that starts with that many in flight fails as already running. |
| `accounts[].maxConcurrentAttempts` | The same for one Account; the row's value when unset. Accounts sharing a `cookiesRef` or `tokenRef` share the smallest limit. |
| `timeoutMinutes` | Positive Attempt time limit, default 15; bounded to Node's timer range. |

On `gemini-website` only `auto` is accepted for every tier. On `chatgpt-website` a
mode is `auto` or a Chat model's slug with an optional thinking effort after a
colon (`min`, `standard`, `extended`, `xhigh`, `max`, `ultra`). The website's own
picker calls `gpt-6-thinking:extended` High and `gpt-6-thinking:standard` Medium
(2026-12-20). The picker pairs no effort with `auto`, so `auto:<effort>` is refused.
A Work-mode slug (ending in `-wm`) is refused: a Work turn spends the
Account's Codex quota, and a website Worker sends Chat turns only. Another value
is refused when the config is read, with an error naming `models`. The DeepSeek
and Kimi modes are under their own sections. `auto` asks the
website to select a mode; the returned category or model slug is recorded without
requiring a match. Unknown fields, a duplicate Account reference, and (for
`chatgpt-website`) a missing `userAgent` also stop the row with a named error.
No website row has an endpoint override.

## Website credential

Sign in to the website in a browser yourself. Copy the **value** of the Cookie
request header from a signed-in website request, without the `Cookie:` prefix. Put
it in `.credentials.yaml` in the Host home, readable only by its owner (`chmod 600`):

```yaml
version: 1
refs:
  GEMINI_WEBSITE_COOKIES_1: '<the Cookie header value copied from the browser>'
  CHATGPT_WEBSITE_COOKIES_1: '<the Cookie header value copied from the browser>'
```

The value gets there without being shown by the
[two steps of the setup guide](../../docs/operations/setup.md#send-a-login-to-the-hosts-machine).

Take each website login, a DeepSeek or Kimi token too, from a private window of its
own. Private windows of one browser that are open together share one session, so a
second sign-in can give the login of the first (seen 2026-12-23).

1. Close every private window, open one and sign in there with one account only.
2. Copy the value: for Gemini, the complete Cookie header of a request to
   `gemini.google.com`.
3. Close the window at once, without signing out, and only then go on to the next
   Account. Signing out ends the session the Host was given.

A Google login is the browser's default Account, so with a second one signed in the
header can hold another Account than the one on screen. Google replaces the cookie
`__Secure-1PSIDTS` of a session while a browser has it open, and the copy the Host
holds then stops working. A login copied this way can still end within hours, as Muse
logins have; replace the credential then by the same steps. How long a website login
lasts is not known.

For ChatGPT, copy the User-Agent the same browser sent and set it as the Account's
`userAgent`; Cloudflare's `cf_clearance` cookie is bound to it. DeepSeek and Kimi
take one token each, under names such as `DEEPSEEK_WEBSITE_TOKEN_1` and
`KIMI_WEBSITE_TOKEN_1`; their sections say which value to copy. Keep any other
credentials already in this file. For further Accounts use `_2` and `_3`, each named
by its own Account entry. The DSH
credentials service resolves the reference anew for every Attempt. No cookie
scanning or browser login is performed, no credential is written back, and no
Turnstile, `so`, WAF, JavaScript or attestation challenge is answered. Two things
a web client does are done: the ChatGPT and DeepSeek rows compute the
proof-of-work their website sets, and the Kimi row exchanges its token for a
short-lived access token at every turn.
When an Attempt reports `signed-out`, sign in again as described above with the email
[`account list`](#which-login-an-account-holds) names and replace
that Account’s credential with the fresh complete Cookie header. Keep the same
Account reference; the credentials service reloads the file for later Attempts.
AGX names `__Secure-1PSID`, `__Secure-3PSID`, `__Secure-1PSIDTS` and
`__Secure-1PSIDCC` as core login cookies. Copy the complete header, since the
website may require more. The Cookie header and every cookie value of 20
characters or more, one in double quotes also without them, are redacted from the model prompt and all recorded strings,
including echoed website responses. A shorter value is a setting such as `1` or
`true`, not a credential: redacting it would corrupt the answer, and the Host
ignores values that short too. The streams carry credential-like values that the log would
otherwise keep: ChatGPT's `resume_conversation_token` event has a `token`, Gemini's
frames a `resumeToken`. Each value of 20 characters or more of a `token`,
`…_token` or `…Token` field, whatever letters, digits and underscores its name begins with, is found in every recorded string and redacted there,
however the turn ended; an answer that writes such a JSON field is redacted too. Treat the credential file and browser's login
files as secrets.

## Which login an Account holds

`system account list` (MCP: `account_list`) lists every website Account with the
email declared for it, the email the website says its credential is signed in as,
and whether it is signed in. It warns when two Accounts of one provider hold the
same login, which adds no quota; when an Account is signed in as another email than
the declared one; and, for a signed-out Account, which email to sign in with, or
which ones are taken when none is declared. Run it after every sign-in.

Each call asks the websites afresh, without a turn, and stores nothing:

| Row | Where the email comes from |
| --- | --- |
| Gemini | The signed-in page. A page that names no email is a signed-out one. |
| ChatGPT | The session call every turn starts with. |
| DeepSeek | `GET /api/v0/users/current`. The website masks it (`ab****yz@example.org`); a masked email matches every whole one it fits, so a warning on it is a likely duplicate, not a certain one. |
| Kimi, Muse, `local-model` | Not asked: the state is `unknown`, and only a declared `email` is compared. |

An Account with a [`machine`](#turns-on-another-machine) is asked from there. A website that does not answer within 20 seconds leaves the state `unknown`, and so does a machine that is away. An
email is a personal detail: it is in the settings and in this answer only, never in
an Attempt's reason or log, which can be published.

How to sign in so that the Cookie header holds the Google Account you mean is under
[Website credential](#website-credential).

### Two Accounts with one login

A login that another Account holds is not kept: the operator is told which number
holds it. For Gemini, ChatGPT and DeepSeek, `account list` finds it once the Account
is listed. For Kimi no check is known: the operator says which email they signed in
with. `account list` does not ask Claude Code and Codex, so for them the operator says
which login it is.

For Muse, `muse-cli status` (0.3.35) prints JSON with a `vm_id`, one for each person
whatever cookies the login has; a refused login says `api/session -> 401`. The
program below runs it for the [sent login file](../../docs/operations/setup.md#send-a-login-to-the-hosts-machine)
and for each stored login named, each in a temporary home of its own, and prints a
short hash of each `vm_id`, never the value. Equal hashes are one person: a new
login must match none, a renewed one only its own number.

```sh
node - ~/muse2-login.txt MUSE_WEBSITE_COOKIES_1 <<'EOF'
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

The comparison was made by hand on 2026-12-23 and found one such pair. This program
was run only against a stand-in of `muse-cli`.

## One Attempt

Only `produces: text` without a `base` is accepted. Other requests fail before
any website access. The Worker builds a [website prompt](src/prompt.ts) from the
shared [text-step content](../work/src/step-text.ts): the step and its instructions,
Memory, Task, earlier texts and evidence, followed by a request for Markdown text.
It includes no working directory, command rules or structured-result instructions.
The Worker sends it in a new conversation, in the way of the row's own section, and
returns the website's answer as `text`, unchanged but for credential redaction and what
that section names, such as citation markers written as addresses. In a step that asks for a report, an answer
with the [form of no report](#when-an-answer-is-no-answer) fails the Attempt. It does not parse
the answer as a CLI's structured final result.

The Worker records the sent prompt, the requested mode separately from the
reported mode or model in `log`, the reported one as `model` (requested mode if unknown),
and the conversation ID in `summary` and `log`. The log retains received
stream text, including a partial answer on failure, within the Host's
[bound on a stored log](../work/README.md#repairs-and-publication-safety): its start and its end. In every row `usage` holds only
`durationMs`, the time from the Attempt's start to its answer or failure, so
modes can be compared by latency; the website reports no token count or cost,
and none is guessed. There is no `quota()` operation: the only Quota reading is the
one a [DeepSeek limit](#deepseek) names. `settle()` of the
five rows that use `fetch` ends the `ssh` of a [turn on another machine](#turns-on-another-machine), the only program
their turns start, whether or not the Account names a `machine` now; that of [Muse](#muse) ends its command. The `ssh` that
[asks another machine for an email](#which-login-an-account-holds) belongs to no Attempt, so no `settle()` ends it.

Every row keeps [ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md):
Accounts are explicit, each has at most `maxConcurrentAttempts` active requests,
one by default, except as [a turn on another machine](#turns-on-another-machine) can outlast its Attempt,
and within an Attempt an uncertain send is never repeated. Non-website errors include the error class, message and cause code
when present, with credential redaction. The requests of the five rows that use `fetch` share one Undici
[dispatcher](src/transport.ts), which accepts up to 128 KiB of response headers without a Node flag and
ends no request for silence: a website that says nothing, before its answer or within it, is waited for until the
Attempt time limit. The calls outside a turn have limits of their own: 20 seconds to
[ask for an email](#which-login-an-account-holds), 10 to delete a chat.
Cancellation aborts the in-flight HTTP request, or stops Muse's command, and returns `cancelled`; the
Attempt time limit does the same and returns `failed`. Neither repeats the turn, and neither proves that the
website stopped generating.
A failed turn ends the Attempt, and why it failed says what happens to the step, in every row:

- **`signed-out`**: a missing credential, one with a character that no header can hold (a line break, an ellipsis a terminal
  put there; no request is made and the reason does not show it), 401/403, a redirect (but for a [local model](#a-local-model)), a Gemini token answer that is no XSRF token (empty, beginning with `<`,
  holding a line break or longer than 512 characters) and an HTML or Cloudflare (`cf-mitigated`) challenge. A person
  must sign in again. An error of ChatGPT that says the account is blocked also [pauses the provider](../work/README.md#when-a-provider-blocks-an-account);
  so does the body of a 401 or 403 to the turn itself, and that to a call before the turn is not read.
- **`quota`**: HTTP 429 (but for a connection [Muse](#muse) refuses, and a [local model](#a-local-model)) and an error that names a usage limit. One that names
  only the website's usage policies is not of this kind.
- **`too-long`**: HTTP 413 and an error that says the text is longer than the website takes. Another provider may take the step.
- **`overloaded`**: nothing says the Account is at fault or the request is wrong. A 5xx or 408 from the website, the Attempt
  time limit, a connection that failed or broke off (Node's `fetch failed` and `terminated`), a stream that ends before
  the turn completed, an error the website reports on the turn (a content filter included, since another provider may
  answer), a completed turn without text or, on Gemini, with nothing but one of the
  [error sentences](#protocol-and-qualification) it is known to write, [no report](#when-an-answer-is-no-answer) where
  one is asked for, a refused fresh XSRF token, and the
  [Muse](#muse) failures that say the service did not answer. The Worker does not repeat the turn; the controller may
  give the step to another Worker while this one rests. That is safe even when the website may have accepted the turn,
  since a website step only writes a text.
- **A plain failure**, which ends the Work: the request itself is refused as wrong (another 4xx, or an error code that
  says the same), a proof-of-work or a WAF challenge the Worker does not answer, a ChatGPT proof-of-work search
  without a result included, and Muse output that cannot be read.

The Worker neither solves a challenge of the last kind nor selects another Account; the controller owns routing.

The paragraph above is common to every row. The Gemini row additionally retries
once on an explicit HTTP 400 XSRF rejection, after refreshing the XSRF token,
using the same rejected request body; no other row retries. The other rows'
routes are described under [ChatGPT](#chatgpt), [DeepSeek](#deepseek),
[Kimi](#kimi) and [A local model](#a-local-model).

## Turns on another machine

An Account of the Gemini, ChatGPT, DeepSeek, Kimi or `local-model` row can run its turns on another machine of the operator, a Mac among
them. The Host stays where it is: for each turn it sends the text and the login over SSH, the same provider code runs there,
and the Host records the result as it does for a turn of its own. Muse refuses the field: its `command` can name a program
that runs it elsewhere.

```yaml
- id: chatgpt-website
  config:
    accounts:
      - ref: chatgpt-website/1
        cookiesRef: CHATGPT_WEBSITE_COOKIES_1
        userAgent: '<the User-Agent of that login>'
        machine:
          name: studio                        # what a reason calls it
          ssh: system-studio                  # user@host, or a name in ~/.ssh/config
          checkout: /Users/system/System      # the checkout of System there
          node: /Users/system/node/bin/node   # the Node there
```

- **What the machine needs.** An SSH login of the Host's user without a password and with a pinned host key
  ([Add another machine](../../docs/operations/add-a-machine.md)), Node 24, and a checkout of the release the Host runs with
  its packages installed (`pnpm install --frozen-lockfile`). It needs no Host, no credential file and no open port but that of SSH.
- **Set and remove.** Add `machine` to one Account and look at `account list` and one turn before the next Account. Take it out
  and the Account's next turn runs in the Host again. The row takes both [live](../host/README.md#edits-while-the-host-serves); a turn that has begun ends where it is.
- **A login used from another address can be signed out** by its website: moving an Account, there or back, can cost a new
  sign-in. No website was tried for this. So the turns and the
  [email question](#which-login-an-account-holds) of an Account always come from the same machine, and no turn moves by itself.
- **A release that changes the protocol** needs the checkout there moved to it too, and its packages installed. `PROTOCOL` in
  [`remote.ts`](src/remote.ts) says which one a side speaks. Until then the Account's turns fail as below. Move it with every
  release: a change to a provider's code reaches these turns only that way, and no protocol number shows that it is missing.
- **When the machine is away,** speaks another protocol or cannot run the program, the Attempt fails as `overloaded` with a reason
  that begins `the machine <name>:`. The text was not sent, the turn does not run in the Host instead, the Account rests and
  another may take the step.
- **A connection lost during the turn** fails the Attempt as `overloaded` too. Whether the website has the text is then not known,
  and it is not sent again.

A turn is two calls of [`@system/work/ssh`](../work/README.md#calls-to-another-machine): `hello`, which compares the protocol and
has 30 seconds, and `turn`, which lasts as long as the turn. The login is only on the stdin of the call: in no command line,
environment, file or line on stderr. What the provider learned that must not be recorded, such as an access token, comes back in
the answer for the Host to redact. An error that nothing in the program catches, which could quote either, ends it with exit
status 1 and without a word of the error; the Attempt fails as `overloaded` with a reason that names the status.

The program writes a space to its stdout every second, which JSON allows before the answer. When that fails, the connection has
ended: it aborts its request, deletes the chat where the row does, and ends, within 15 seconds in all. That is how a cancelled Attempt
and a stopped Host end the turn there; the log then lacks what the stream had brought. The time limit of the row is
kept there, so a turn that reaches it still says how far it came; the Host waits at most 15 seconds more for that answer. The
same limit ends a turn whose network was cut without a word, which the program there may not notice before. The program
exits at most 15 seconds after that limit, also when its answer cannot be written because nobody reads it. It exits 30
seconds after its start when by then it has read no whole request of a turn or an email question, as when its stdin is
never closed.
Of the raw stream comes back only what the Host [stores of a log](../work/README.md#repairs-and-publication-safety): with the lines before it, a log over
256 KiB is its first 64 KiB, a line that counts what was left out, and its end. The program redacts the login, what the
provider learned and the tokens of the stream before it cuts, since a cut through one would leave a part that the Host cannot find; the Host redacts what arrives again.
The text, the model and the conversation come back whole. An answer over 64 MiB, as a program that misbehaves or one that sends its
whole stream can give, fails the Attempt as `overloaded` with a reason that says it was too long. The Host stores no text over 256 KiB, wherever the turn ran.

An Account with a `machine` can have more turns under way than `maxConcurrentAttempts`, because an Attempt can end while its
turn there goes on: `failed` when the connection is lost, `cancelled` on a cancel or a stop of the Host, and `lost` when the
Host died. For that last one the next Host asks `settle`, which ends only the `ssh` on the Host's machine, also when `machine` was
taken out of the Account meanwhile. The Account's
capacity is then free, so its next turn can run beside the old one: for at most 15 seconds after a closed connection, and, when
the network was cut without a word, up to the row's `timeoutMinutes` and 15 seconds more. Each Attempt that ended so can cost
one more turn of the login for that time, and the quota of a turn whose answer is lost.
[ADR-0004](../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability) records this exception.

## Protocol and qualification

Ported from [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0),
commit `51f8b9a823f64e67af7345398c587b745d1f6dc0`, under MIT, with the
[license](LICENSE.agx) and source-line attribution in each ported file. The
HTTP route is `chat_http_mode`, not WebChannel. Its subscription endpoint is
on `gemini.google.com`; AGX's `DEFAULT_PA_HOST` and SAPISIDHASH authorization
belong to its other transport and are not sent by `chat_http_mode`. The prompt is
one BG3 GraphQL HTTP subscription in a new temporary conversation (`isTemporaryChat`,
set where the website's own client sets it); its streamed snapshots hold the answer
and the `c_…` conversation ID. A later snapshot replaces the text before it, unless it is only the beginning of that
text; the one that ends the turn always does, when it has text. The turn must end with the phase `COMPLETED`.

Gemini reports some faults as the text of its answer, such as "I seem to be encountering an error. Can I try something
else for you?". The sentences known from AGX are in [`protocol.ts`](src/providers/gemini/protocol.ts) (`CANNED`). They are
dropped from the start of a text. When the last text of a completed turn is nothing else, the turn has no text, also when an
earlier frame had some. Other text beside such a sentence, or a text that quotes it, is an answer.

## ChatGPT

The `chatgpt-website` row replays the ChatGPT web client's own request flow on
`chatgpt.com`, from Node with the Account's cookies and User-Agent:

1. `GET /api/auth/session` yields the access token.
2. `POST /backend-api/sentinel/chat-requirements` returns a requirements token and
   a proof-of-work challenge (a seed and a difficulty).
3. The Worker computes the proof-of-work the web client computes — a SHA3-512
   search over a base64 config, as the official client does — and sends the turn
   to `POST /backend-api/f/conversation` with the requirements and proof tokens.
   The search gives the Host's thread back after every thousand tries and stops when
   the Attempt is cancelled or times out. One without a result after 500,000 tries
   is a [plain failure](#one-attempt), before the turn is sent.
4. The streamed answer, its `conversation_id` and its `model_slug` (`auto`
   resolves to the website's default, `gpt-6` on 2026-12-20) are read from the
   event stream. The stream sends whole messages or deltas against the message
   it last added; only the text of an assistant message with text parts is the
   answer, so what extends a thinking message is not. A delta names a field and
   an operation (`replace` puts a new text in place of the old one); one that names
   neither continues the field named last. A string that continues a `patch`, whose value is a
   list of operations, has no known place: a turn whose answer has one fails as `overloaded`. When the
   website searched the web, the text marks each citation (`<Cite ref="…"/>`)
   and the message metadata holds the reference's address. The Worker writes
   each marker as its address in parentheses, without `utm_source`, and drops
   a marker whose address the stream did not give.

The answer is the last assistant message with a text that is not empty. The turn is complete when that
message and every assistant message after it are finished, whether the stream says so in the
message or by a later patch. When the stream ends with `[DONE]`, only the answer counts: a message without
text after it costs nothing, whatever its status, and an answer that names no
status is finished too; one whose status is another than `finished_successfully` is not. A
stream that ends otherwise fails, even with partial text. In a step that
[asks for a report](#when-an-answer-is-no-answer), the answer is the last message with a quotation line, else the
last that has not the form of no report, with its citation markers written as addresses; one that named a status
and was not finished is passed over. An error in the stream
may be a sentence or an object; an object is read by its `message`, `code`, `type`,
`detail` and `error`, for the kinds [every row](#one-attempt) has.
A proof-of-work challenge without a seed or a hex difficulty fails
before the turn is sent. An HTTP 5xx is a server fault: its body is not read for
a sign-in or usage-limit state. The access token is redacted from every recorded
field, like the cookie values. Each turn is a temporary chat
(`history_and_training_disabled`): on 2026-12-20 such a turn answered normally,
stayed out of the Account's conversation list, and could not be read again by its
ID (404).

The proof-of-work computation is ported from
[chat2api](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30),
commit `a63a90cec90dea3fea3e272d22f8c5799de14e30`, under MIT, with the
[license](LICENSE.chat2api) and source-line attribution in each ported file. The
preimage config is a small, honest array, not chat2api's browser-fingerprint
tables; the server checks only the hash of the base64 config, never its contents.

**Turnstile and `so` are not answered.** The sentinel also marks a Turnstile token
and an `so` token as requested. This package never computes, solves, forges or
replays them. On 2026-12-20 a turn was accepted with the proof-of-work token
alone (see [RES-0013](../../docs/research/RES-0013-website-workers.md#chatgpt-c0--2026-12-20)),
but the website may begin enforcing them at any time; a turn it then refuses is
reported as `signed-out`, not worked around. Answering those challenges would need
the hybrid browser route [RES-0013](../../docs/research/RES-0013-website-workers.md#chatgpt)
describes and an ADR-0006 amendment, both out of scope here.

## DeepSeek

The `deepseek-website` row replays the web client of `chat.deepseek.com`. The
credential is the value of the `userToken` entry the signed-in page keeps in its
local storage (the `value` inside its JSON), sent as `Authorization: Bearer`. A
turn without it is refused by the website (code 40002), so an Account must be
signed in. In the browser's developer tools, local storage is under Application or
Storage; that path was not tried for this text.

1. `POST /api/v0/chat_session/create` opens a chat session for this turn alone.
2. `POST /api/v0/chat/create_pow_challenge` returns a proof-of-work challenge.
   Its algorithm, `DeepSeekHashV1`, is SHA3-256 whose Keccak permutation leaves
   out the first of its 24 rounds; the Worker searches for the number below the
   challenge's difficulty whose hash of `<salt>_<expire_at>_<number>` is the
   challenge, as the web client does. The website asked for 144,000 on
   2026-12-21, a search of about 2 seconds. The search gives the Host's thread
   back after every thousand numbers and stops when the Attempt is cancelled or
   times out. A challenge with another algorithm, a malformed hash or a
   difficulty above 300,000 fails before the turn is sent.
3. `POST /api/v0/chat/completion` sends the prompt with the answer in the
   `x-ds-pow-response` header. The mode sets the website's two switches:
   `chat` (neither), `think` (DeepThink), `search` (Search) and `think-search`
   (both). The model's thinking and search steps are not part of the answer.
   Search results arrive as pages the model opened; each `[reference:N]` in the
   answer is written as the address of the Nth opened page in parentheses, and
   a marker without a page is dropped.
4. After every turn, whatever its end, `POST /api/v0/chat_session/delete` removes
   the session; the log records the result. Only the session this turn created is
   ever deleted.

The stream must end with the status `FINISHED`. The answer is the text of its `RESPONSE` fragments, with an empty
line between two that have another fragment between them. A WAF challenge
(`x-amzn-waf-action`) fails the Attempt without solving it, 401, 403 and the
codes 40002 and 40003 report `signed-out`, and 429 reports `quota`. A code from 40000
to 49999, such as 40301 for a proof-of-work, names the request as wrong, even under
HTTP 200.

A used-up limit is refused inside the stream as "Usage limit reached. Your limit will
reset on Dec 24, 2026 at 01:00." It reports `quota` with a Quota reading whose window is
full and ends at that time. The website names no time zone; Attempts of 2026-12-22
showed it is UTC+8. A time written another way, past or more than 31 days away gives
`quota` without a reading. A turn sent too soon after others gets a stream that holds
only the hint "Messages too frequent", with the same `rate_limit_reached` (seen
2026-12-22) and no reset: it reports `overloaded`, so the Account
[rests](../work/README.md#how-long-an-account-rests).
The model the
stream reports is recorded (`default` in every mode on 2026-12-21). The web
client's `expert` model is not a mode here: a turn that asked for it was answered
as `default` on 2026-12-21.

The Keccak permutation is written for this package from its specification;
a test proves the full 24-round variant equals Node's `sha3-256`, and another
solves a challenge the website issued.

## Kimi

The `kimi-website` row replays the web client of `www.kimi.ai` (or `www.kimi.com`,
chosen from the audience of the token). The credential is the `refresh_token` the
signed-in page keeps in its local storage: a JWT, valid for 90 days on
2026-12-21. Every turn exchanges it at the website's `RefreshToken` call for an
access token of about 15 minutes; the new refresh token returned is not stored,
since the old one stayed valid after use. A turn without a token is refused
(401): an Account must be signed in. Both tokens are redacted like the
credential. The browser's developer tools show local storage as
[DeepSeek](#deepseek) says.

The turn is a Connect stream (`application/connect+json`) to
`ChatService/Chat` with the website's search tool on. A mode is a Chat model's ID
with an optional reasoning effort after a colon (`none`, `low`, `high`, `max`):
`k28-instant`, the default, and `k28-instant:low`, which thinks before it
answers, were run on a free Account on 2026-12-21. An agent model (an ID that
contains `agent`) spends the Account's monthly credits and is refused. A free Account
has a limit over five hours beside them ([seen live](../../docs/research/RES-0013-website-workers.md#live-runs-of-the-rows)). Kimi's
Deep Research is a separate assistant, not a model, and this row does not call it. The answer is the text blocks of
the reply, without the thinking blocks, with an empty line between two that have
another block between them; each `<REF>…</REF>` citation is written
as the addresses of its search results in parentheses, or dropped when the
stream gave none. The turn is complete when the message reports
`MESSAGE_STATUS_COMPLETED`. After the turn
the Worker deletes the chat it created (`DeleteChat`), whatever the end.

An error is read the same way in the stream and in the JSON body of a refused `Chat` call, such as one with HTTP 400:
`unauthenticated` reports `signed-out`; `resource_exhausted` and a usage or rate
limit reason report `quota`; a text that is too long reports `too-long`. A refused call that names none of these is
told by its HTTP status. In the stream, `invalid_argument`, `out_of_range` and `unimplemented` name the request as wrong;
another error reports `overloaded`, with its code in the reason.
The message and envelope shapes agree with
[kimi-chat's protocol notes](https://github.com/paceyw/kimi-chat) (MIT); no code was taken from it.

## Muse

The `muse-website` row reaches [muse.ai](https://muse.ai/), Meta's personal agent,
through the [muse-cli](https://github.com/nikships/muse-cli) command (MIT,
version 0.3.35 read on 2026-12-21), which speaks the muse.ai gateway itself: HTTPS
sign-in, then a Noise-XX WebSocket to the Account's own VM. The package runs it as a
process and takes none of its code. Installing it is in the
[setup guide](../../docs/operations/setup.md#a-muse-account).

A turn makes a home of its own in the system's temporary directory, writes the
credential there as `~/.config/muse-cli/cookies.txt` (mode 600), and runs
`muse-cli`, in a [process namespace](../runtime/README.md#the-process-namespace) that ends with the turn or the Host, with that `HOME`, `PATH`, `LANG`, the `MUSE_*` variables and the Attempt's mark `SYSTEM_ATTEMPT` only:
`session-start` opens a side chat, `send <text> --thread <id> --wait <waitSeconds>`
sends the step's text once ([not on a command line](#the-text-is-not-on-a-command-line)) and returns the first finished reply,
`history --thread <id> --limit 20 --raw` is then [read](#when-a-read-fails), every 5 seconds (or every `settleSeconds`
when that is shorter, at least 1), until it has stayed quiet for
`settleSeconds` with no reply still being written, and `session-delete <id>` deletes
that side chat whatever the end; the home is then [removed](#the-private-home). The wait for the answer ends at the
last read from which the next pause would pass `waitSeconds` after the send or the last 15 seconds before the
Attempt time limit, so up to one pause earlier; those 15 seconds are for that read. A finished reply that is still settling is then the answer. The main chat and the
other side chats are never read or touched. The only mode is `auto`: muse.ai picks
the model.

Muse is an agent: its first reply may only announce the work ("Synthesizing the three
investigation reports…") and the answer come in a later message, which `send` does not wait
for. The answer is the side chat's last finished reply after the send, leaving out a message
the agent pushes of its own (one that names itself as the message it answers). Only a reply with the status `completed`
is finished. One whose status is a word for a failure, such as `failed` or `cancelled` (`FAILED` in
[`index.ts`](src/providers/muse/index.ts)), is no reply; one with no status or any other word is still being written. The failure
words are a guess, not read from muse.ai. That holds for the reply `send` returned too, once the side chat shows it: when no
finished reply is left, the Attempt fails as `overloaded`. In a step that asks for no
report, a last reply with the [form of no report](#when-an-answer-is-no-answer), such as "Tell me if you want
more detail.", does not replace a longer answer: when an earlier finished reply has more than 300 characters, the
last such one is the answer. A reply still
being written when that wait ends fails the Attempt as `overloaded`, and the reason gives the time waited since the send. An assistant event without
text is not a reply: it is never the answer, and it does not hold the turn, whether it has a status or not.

The quiet and the wait are measured on a clock that a change of the machine's time does not move.
Each new event of the side chat restarts the quiet; more text in a reply still being written, and its
end, do not. So a reply written for longer than `settleSeconds` is taken at the first read after its end.

In a step that [asks for a report](#when-an-answer-is-no-answer) the answer is the last finished reply with a quotation line, else the
last that is a report, so a closing message after it ("That is the full report, see https://…") does not replace it. While every reply is
[no report](#when-an-answer-is-no-answer), the side chat is read on until a report comes, the side
chat has been quiet for 5 minutes with no reply still being written, or the wait for
the answer ends, whichever is first. Without a report the Attempt fails as `overloaded`, and the reason gives the time
waited since the send.

Two rules act only while a report is waited for, that is in a step that asks for one as long as
no finished reply is a report: the first text of a reply and a change of its status, such as its end,
restart the quiet too, and once the side chat has been quiet for `settleSeconds` it is read every 30
seconds, or as often as before once 30 seconds no longer fit before `waitSeconds`. A report that ends then is therefore seen up to 30 seconds later, and is taken at that read
when no newer event restarted the quiet and no other reply is still being written.

### When a read fails

Once `send` has returned a reply, a read of the side chat that fails as `overloaded` (a gateway fault, a refused connection)
or prints no JSON is made again after the next pause, and the text is not sent again. A failed read neither restarts the quiet
nor ends the wait. When the last read before the wait ends is such a one, the Attempt fails for its reason. A read
that fails in another way ends the Attempt at once: a refused login, the Account's limit or a refused
request. The log of a turn that went on names how many reads failed, not each of them.

A refused login (`auth error`, gateway status 401 or 403) reports `signed-out`.
A gateway status 429 reports the Account's limit as `quota`, except the one `muse-cli` makes when the
gateway refuses its connection ("Muse's gateway refused the WebSocket connection (HTTP 429)."): that
is no limit, and reports `overloaded`, so the Account [rests](../work/README.md#how-long-an-account-rests). A failure that says the service did
not answer reports `overloaded`: no reply in time, a reply still being written when the
wait ends, no report, or a `muse-cli` command that failed, at a gateway fault (including status 408 or 409) or because it could not be
run. Each hands the step to another Worker that offers it, such as a
[stand-by](../work/README.md#routing); the text is never sent to Muse again. A request
refused for itself is a plain failure and ends the Work: arguments the command does not take (`usage:`) and a
gateway 4xx other than 401, 403, 408, 409 and 429. So is output that cannot be read, of a read of the side chat
only [when the wait ends with it](#when-a-read-fails).
Cancelling the Attempt stops the command, or the pause between two reads. From the cancel on, all tries to
delete the side chat together get at most 15 seconds, a running call included: the side chat may then stay, and
the log says so. Muse acts on whatever apps
the Account has connected, so an Account for System has none.

### The private home

The home of a turn is `system-muse-<hash of the Attempt's ID>-<six random characters>` in the temporary directory of the
Host (`TMPDIR`, else `/tmp`), readable by the Host's user alone. The turn removes it at its end, the login first. What cannot be removed costs no answer and
is named on the Host's stderr.

A killed Host leaves the home, with the login. The next Host settles the Attempt: the row's `settle` ends what
still carries the Attempt's mark, and while such a process is left it answers `false` and touches no home. Then it
removes the homes of that Attempt, answers `true` and says on stderr what it could not remove. It waits at most 10 seconds
for the removal, which goes on after the answer. A link, a directory of another user and the home of
another Attempt are left alone. A home is found only while both Hosts have the same temporary directory.

### The text is not on a command line

Every user of the machine can read the command line of a process, and `muse-cli` takes
the text only as an argument of `send`. So `send` is started as the interpreter that the
command's first line names, with `-c` and a launcher of a few lines: the launcher reads
the text from stdin, puts it among the arguments inside the process and runs the script
as `__main__`, with the script's directory on the module path. The command must therefore
be a readable Python script whose first line is `#!<path to python>` or
`#!/usr/bin/env python3`. Another command, such as a shell wrapper or a compiled program,
fails the Attempt as `overloaded` before anything is started; the text is never put on a
command line instead. `session-start`, `history` and `session-delete` carry no text and
start the command itself.

muse-cli sends a text as one encrypted message of at most 65,535 bytes, its envelope
included, and does not split it. It writes the text into JSON with every character
outside printable ASCII escaped, so the size that counts is that of the escaped text:
a newline or a quote takes 2 bytes, `é` or `中` 6, an emoji 12. A text over 64,511
such bytes is refused before `muse-cli` is started, as `too-long`: the step goes to
a Worker of another provider that offers it, a stand-by included, and the Account
neither rests nor changes state. The reason gives the size of the text and the limit.

## A local model

The `local-model` row sends a turn to a server that the operator runs on their own machine and that speaks the streamed
OpenAI chat protocol, such as `llama-server` of [llama.cpp](https://github.com/ggml-org/llama.cpp). It is for scheduled
text work, such as [sorting research results](../../docs/operations/setup.md#let-an-account-sort-research-results), that
should use no provider's quota. How to start a server and add the Account is in the
[setup guide](../../docs/operations/setup.md#a-local-model).

A turn is one `POST <endpoint>/chat/completions` with the key as `Authorization: Bearer`, the exact model name of the tier,
`stream: true` and the text as one user message. It is sent once, and a redirect is not followed. The answer is the joined
`delta.content`. Thinking that the server puts in `delta.reasoning_content` is in the log alone; thinking that it leaves in
`delta.content` is part of the answer. The answer is complete when the stream gave the `finish_reason` `stop`.

- **Loopback only.** The endpoint is `http` on the machine that runs the turn, so the server opens no port to others. For
  a server on another machine, give the Account a [`machine`](#turns-on-another-machine) and write the endpoint as that
  machine sees it. A checkout there of a release without this row answers that it runs no turn of it, and the Attempt fails
  as `overloaded`.
- **Models.** `models` names each model as the server does. There is no default. `standard` is required, because a step
  whose Work names no tier takes it; `economy` and `frontier` are optional.
- **Set at the server.** The row has no setting for sampling, thinking or the size of the context, and sends none: the server
  is started with them. System never starts or stops the server, and downloads no model.

- **A text too long for one server is not tried on another.** After `too-long` the Host passes over
  [every other Account of the row](../work/README.md#routing) for that step, also one whose server has a larger context: the
  step goes to a Worker of another provider that offers it, or fails for want of one. So servers of different context sizes do
  not stand in for each other there. Give the capability of long texts only to Accounts whose servers have the context for them.

Beside what [every row](#one-attempt) reports, with the key in place of a sign-in:

| What the server says | The Attempt fails as |
| --- | --- |
| HTTP 503, as `llama-server` answers while it loads a model, or a refused connection | `overloaded` |
| HTTP 429, a busy server: it has no quota | `overloaded` |
| A redirect, which a wrong `endpoint` can give | A plain failure that names `endpoint` |
| HTTP 404: a wrong path in `endpoint`, another program on its port, or a model name the server does not know | A plain failure that names `endpoint` and `models`; what the server said is in the log |
| `error.type` `exceed_context_size_error`, in a refusal or in the stream | `too-long` |
| `finish_reason` `length`, an answer cut at the server's limit, or any other but `stop` | `overloaded`; the part that came is in the log |
| A stream that ends without a `finish_reason`, or an event in it that is no JSON | `overloaded` |
| Another `error` in the stream | `overloaded`, with its `type` in the reason |

Limits:

- Other servers of the protocol were not tried, and one that names a text that is too long in other words gives a plain
  failure. No real server was tried: the tests use a stand-in.
- The model reported is what the server writes in its stream, which can be another name than the one asked for.
- [Cleaning](../research/README.md#what-cleaning-removes) does not count the row as a website: the log of a turn is kept for
  `logs`, not `websiteLogs`, and its prompt is not removed.

## When an answer is no answer

A website agent may end its turn with a text that only says what it is about to do, asks
whether it may, or refuses. Such a text is not a report. The Attempt fails as `overloaded`, with the text in
its reason: the Account rests and another may take the step. The text is not sent again.

[`isNoReport`](src/answer.ts) tells it by its form alone, whatever its words: at most 300 characters,
no quotation line (`>`), no `http://` or `https://` address, and not both lines that the synthesis of `research` is
asked for, such as `Decision: cannot tell` and `Evidence: 0 of 3 found`, each at the start of a line: a short synthesis
with them is an answer. Of the 1716 succeeded research reports
on the operator's Host, read on 2026-12-22, 47 had that form (12 of 375 from Gemini, 35 of 758 from Muse) and
none was a report: the longest had 212 characters, and the next shortest text without a quotation and
an address had 1798. A report that found or could open nothing is told the same way, so one of that
form is handed on too. The form is judged in three places:

- **Gemini**, in every step: the answer holds the address of a card with a button
  (`http://googleusercontent.com/action_card_content/<number>`), and what is left without that
  address has the form. The reason says only that the answer was a card with a button and a short text.
- **Muse**, in a step that asks for a report: every finished reply has the form when the
  [wait for a report](#muse) ends.
- **Every row**, in a step that asks for a report: the answer of the completed turn has the form.

A step asks for a report when its Workflow instructions
ask for `Source:` addresses and it reads no earlier text, such as `report` of `research` and the first
step of `attest`, or when it reads earlier texts and its instructions tell it to keep passages "by its
label", as `synthesis` of `research` does. Any other step (a check of a report, a sort, a brainstorm and
its synthesis) may be answered in a line, so its reply is taken as it is.

An announcement that holds a source's address is taken as an answer.

## Known limits

There is no reattach: a Host restart mid-answer sends the step again in a new
conversation. The operator chose temporary chats over reattach (2026-12-20): a
temporary ChatGPT turn cannot be read again by its ID. Gemini turns are temporary
too; whether one can be read again was not checked. DeepSeek and Kimi have no
temporary chat: their Workers delete the chat after the turn, so a turn cut before
the deletion leaves its chat on the Account. There is no provider-native
Deep Research mode, attachment, browser transport, WebChannel, quota query or
remote-job recovery in these adapters.

The `research` Workflow does exist and is owned by [`work`](../work/README.md#investigate-and-research).
A website Account can be configured with `research.investigate` and
`research.synthesis` capabilities, but capability registration is not a live
qualification of a provider's search mode or its ability to return independently
verifiable source quotations. The website turns remain ordinary Chat turns, not
provider-native Deep Research jobs. See the
[research operation guide](../../docs/operations/work-and-clients.md#ask-for-research).

On Gemini, the build label and query signature are refreshed from the signed-in
page with AGX's pinned fallbacks; these age with website changes. On ChatGPT,
Turnstile and `so` are not answered, so a turn the website refuses for lack of
them fails as `signed-out`. DeepSeek's page sits behind WAF
challenges that are not answered either; DeepSeek's API did not challenge on
2026-12-21. Node's HTTP and TLS fingerprint is not a browser's; its effect is
unverified. A changed private protocol or expired cookies may stop any Worker. No scheduled live probe or automatic session renewal is
provided by this package.

## Other research websites and clients

[RES-0018](../../docs/research/RES-0018-free-research-websites.md) lists other free
research websites, clients not to use, and the trial of OmniRoute, which was dropped.
[ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
allows the websites of this package's rows (Gemini, ChatGPT, DeepSeek, Kimi and Muse) and no other,
and beside them a [local model](#a-local-model), which is no website.

## Tests

```sh
node --test packages/website/tests/*.test.ts
node --test packages/host/tests/boot.test.ts
```

[`gemini.test.ts`](tests/gemini.test.ts),
[`chatgpt.test.ts`](tests/chatgpt.test.ts),
[`deepseek.test.ts`](tests/deepseek.test.ts) and [`kimi.test.ts`](tests/kimi.test.ts) use a localhost website
stand-in, and [`muse.test.ts`](tests/muse.test.ts) a stand-in of the muse-cli
command, with fixed protocol inputs, without contacting
any website. [`local-model.test.ts`](tests/local-model.test.ts) uses a localhost stand-in of a server. [`contract.test.ts`](tests/contract.test.ts) runs all six rows under the cases every Worker
passes, mounts each from its module and looks for a Worker of each Account, and gives the five that use `fetch` a short text
where a report is asked for. [`machine.test.ts`](tests/machine.test.ts) runs the real program of
[another machine](#turns-on-another-machine) through the stand-in for `ssh` of `verification` and compares its results with those of turns in the Host.
Together they cover config
rejection, Account registration, text-only requests, streamed readback and
reported model, send-once, unavailable classes, redaction, cancellation and the
Attempts at once an Account allows; `gemini.test.ts` also the config, text-only rule and limit on Attempts that
every row takes from [`row.ts`](src/row.ts), and the sole XSRF retry, and
`chatgpt.test.ts` that the proof-of-work the stand-in issues is genuinely solved
and that no Turnstile or `so` token is computed; `deepseek.test.ts` that the
hash matches SHA3-256 and solves a challenge the website issued, and it and
`kimi.test.ts` that the chat is deleted after a turn however it ended and that a failed delete costs no answer. The Host test
boots the Profile in a temporary home and checks that every row mounts from its
module. These
tests do not qualify live website behavior.
