# Website Workers

This package gives the Profile six text Worker rows: five, one per provider,
[`@system/website/gemini`](src/providers/gemini/index.ts) (`gemini-website`),
[`@system/website/chatgpt`](src/providers/chatgpt/index.ts) (`chatgpt-website`),
[`@system/website/deepseek`](src/providers/deepseek/index.ts) (`deepseek-website`),
[`@system/website/kimi`](src/providers/kimi/index.ts) (`kimi-website`) and
[`@system/website/muse`](src/providers/muse/index.ts) (`muse-website`), and
[`@system/website/openai-compatible`](src/providers/openai-compatible/index.ts)
(`openai-compatible`) for an endpoint of the streamed OpenAI chat protocol, such as a
gateway ([OpenAI-compatible endpoint](#openai-compatible-endpoint)). Each registers one
text Worker per explicitly listed Account, which spends that signed-in website's
subscription or free quota, or the free quota behind the endpoint, using Node's `fetch`.
The package owns website session requests, endpoint chat requests and text readback. It owns no repository, CLI, browser, paid API or sign-in; it
creates no worktree. Work owns routing and Attempt records.

## Boundaries and entry points

Each provider has its folder under [`src/providers`](src/providers): `index.ts` is the
row, `protocol.ts` the parts of its web protocol that need no network, and Gemini and
ChatGPT keep their HTTP calls in `http.ts`. The rows export `GeminiConfig`,
`ChatgptConfig`, `DeepseekConfig`, `KimiConfig`, `MuseConfig` and `OpenaiCompatibleConfig`. Every row is made by one factory,
[`websiteRow`](src/row.ts), which owns the Account schema, the config parser used
when the row mounts, the limit on Attempts at once, redaction and the Attempt
record; a provider supplies only its turn. Each Account implements
[`Worker`](../work/src/ports.ts), including its `secrets()` (the credential and
each cookie value of 20 characters or more, so the Host can withhold them from
anything it publishes; an unreadable credential gives none, and the call never
throws).
This is layer 2: it imports `work` for that port and the pure shared
[`runtime/prompt`](../runtime/src/prompt.ts) for text-step content. The Host loads
the rows through its Profile; this package imports no Host code.

[ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
governs Account isolation, send-once and unavailability.
[RES-0013](../../docs/research/RES-0013-website-workers.md) holds protocol research,
browser observations and the qualification plan.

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
- id: openai-compatible
  config:
    accounts:
      - ref: openai-compatible/1
        tokenRef: OMNIROUTE_KEY_1
        endpoint: http://127.0.0.1:20128/v1
        provider: kimi-website
        connection: <the gateway's connection ID>
        models: { standard: kimi-web/k28-instant }
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/<you>/.local/bin/muse-cli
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
| `accounts[].waitSeconds` | Muse only: how long one send waits for the reply, 10 to 3600, default 900, counting the time the side chat takes to finish it; `timeoutMinutes` still bounds the Attempt. |
| `accounts[].settleSeconds` | Muse only: how long the side chat must stay quiet, every reply finished, before its last reply is the answer; 0 to 300, default 30. |
| `accounts[].tokenRef` | DeepSeek and Kimi: credential name holding the website's token; `openai-compatible`: the endpoint's key. Required. |
| `accounts[].endpoint` | `openai-compatible` only: the base address the chat call is sent to, ending before `/chat/completions`. `https`, or `http` on this machine only (`127.0.0.1`, `localhost`, `[::1]`). Required. |
| `accounts[].provider` | `openai-compatible` only: who really answers, declared as the Worker's provider ([routing](../work/README.md#routing)). A lowercase name; to count as one provider with a row of its own, use that row's name, such as `kimi-website`. Required. |
| `accounts[].connection` | `openai-compatible` only: the gateway connection the turn is pinned to, sent as `x-omniroute-connection`. Optional. |
| `accounts[].email` | The email you sign this Account in with. Optional; it is what [`account list`](#which-login-an-account-holds) compares and what it tells you to sign in with again. |
| `accounts[].capabilities` | Default `[brainstorm.idea, brainstorm.synthesis]` on Gemini, `[brainstorm.idea]` on the other rows. |
| `accounts[].models` | Tier (`economy`, `standard`, `frontier`) to a mode. Default `{ standard: <the row's default mode> }`: `auto`, `auto`, `chat`, `k28-instant`; `openai-compatible` has none and maps each tier to an exact model ID of its endpoint. A mapped tier adds `tier.<tier>` to the capabilities. |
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
Only `openai-compatible` names an endpoint in the Profile; the website rows have no endpoint override.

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
When an Attempt reports `signed-out`, sign in again in the browser with the email
[`account list`](#which-login-an-account-holds) names and replace
that Account’s credential with the fresh complete Cookie header. Keep the same
Account reference; the credentials service reloads the file for later Attempts.
AGX names `__Secure-1PSID`, `__Secure-3PSID`, `__Secure-1PSIDTS` and
`__Secure-1PSIDCC` as core login cookies. Copy the complete header, since the
website may require more. The Cookie header and every cookie value of 20
characters or more are redacted from the model prompt and all recorded strings,
including echoed website responses. A shorter value is a setting such as `1` or
`true`, not a credential: redacting it would corrupt the answer, and the Host
ignores values that short too. The streams carry credential-like values that the log would
otherwise keep: ChatGPT's `resume_conversation_token` event has a `token`, Gemini's
frames a `resumeToken`. Each value of 20 characters or more of a `token`,
`…_token` or `…Token` field is found in every recorded string and redacted there,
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
| Kimi, Muse, `openai-compatible` | Not asked: the state is `unknown`, and only a declared `email` is compared. An `openai-compatible` Account is compared with those of the `provider` it names. |

A website that does not answer within 20 seconds leaves the state `unknown`. An
email is a personal detail: it is in the settings and in this answer only, never in
an Attempt's reason or log, which can be published.

A Google login is the browser's default Account. Copy Gemini cookies from a private
window with one Google Account signed in, or the header can hold another Account
than the one on screen.

## One Attempt

Only `produces: text` without a `base` is accepted. Other requests fail before
any website access. The Worker builds a [website prompt](src/prompt.ts) from the
shared [text-step content](../runtime/src/prompt.ts): the step and its instructions,
Memory, Task, earlier texts and evidence, followed by a request for Markdown text.
It includes no working directory, command rules or structured-result instructions.
The Worker sends it as one BG3 GraphQL HTTP subscription in a new temporary
conversation (`isTemporaryChat`, set where the website's own client sets it),
reads the streamed snapshots, and returns the website's
answer verbatim as `text` (apart from credential redaction). It does not parse
the answer as a CLI's structured final result.

The Worker records the sent prompt, the requested mode separately from the
reported mode in `log`, the reported mode as `model` (requested mode if unknown),
and the `c_…` conversation ID in `summary` and `log`. The log retains received
stream text, including a partial answer on failure, within the Host's
[bound on a stored log](../work/README.md#repairs-and-publication-safety): its start and its end. In both rows `usage` holds only
`durationMs`, the time from the Attempt's start to its answer or failure, so
modes can be compared by latency; the website reports no token count or cost,
and none is guessed. Quota readings are unknown and omitted; there is no
`quota()` operation. `settle()` returns
true because no local process outlives an Attempt.

Every row keeps [ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md):
Accounts are explicit, each has at most one active request, and an uncertain
send is never repeated. A 5xx, broken stream, timeout or network failure fails
the Attempt. Non-website errors include the error class, message and cause code
when present, with credential redaction. Requests use a package-local Undici
dispatcher accepting up to 128 KiB of response headers, without a Node flag.
Cancellation aborts the in-flight HTTP request and returns `cancelled`; the
Attempt time limit aborts it and returns `failed`. Neither repeats the turn.
Missing cookies, 401/403, an empty Gemini XSRF token and an HTML or Cloudflare (`cf-mitigated`) challenge
report `signed-out`; a person must sign in again. HTTP 429 and a usage-limit
error report `quota`. A 5xx from the website (Gemini, ChatGPT, Kimi, an OpenAI-compatible
endpoint), the Attempt time limit and a connection that failed (Node's `fetch failed`)
report `overloaded`: the Worker does not repeat the turn, and the controller may give the
step to another Worker while this one rests. A broken stream does not. The Worker neither solves a challenge nor selects another
Account; the controller owns routing.

The paragraph above is common to every row. The Gemini row additionally retries
once on an explicit HTTP 400 XSRF rejection, after refreshing the XSRF token,
using the same rejected request body; no other row retries. The other rows'
routes are described under [ChatGPT](#chatgpt), [DeepSeek](#deepseek) and
[Kimi](#kimi).

## Protocol and qualification

Ported from [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0),
commit `51f8b9a823f64e67af7345398c587b745d1f6dc0`, under MIT, with the
[license](LICENSE.agx) and source-line attribution in each ported file. The
HTTP route is `chat_http_mode`, not WebChannel. Its subscription endpoint is
on `gemini.google.com`; AGX's `DEFAULT_PA_HOST` and SAPISIDHASH authorization
belong to its other transport and are not sent by `chat_http_mode`.

AGX's mode table remains ported protocol data, not a list of qualified Profile
settings. Provider wire identifiers retain their original spelling.

## ChatGPT

The `chatgpt-website` row replays the ChatGPT web client's own request flow on
`chatgpt.com`, from Node with the Account's cookies and User-Agent:

1. `GET /api/auth/session` yields the access token.
2. `POST /backend-api/sentinel/chat-requirements` returns a requirements token and
   a proof-of-work challenge (a seed and a difficulty).
3. The Worker computes the proof-of-work the web client computes — a SHA3-512
   search over a base64 config, as the official client does — and sends the turn
   to `POST /backend-api/f/conversation` with the requirements and proof tokens.
4. The streamed answer, its `conversation_id` and its `model_slug` (`auto`
   resolves to the website's default, `gpt-6` on 2026-12-20) are read from the
   event stream. The stream sends whole messages or deltas against the message
   it last added; only an assistant message's text is the answer. When the
   website searched the web, the text marks each citation (`<Cite ref="…"/>`)
   and the message metadata holds the reference's address. The Worker writes
   each marker as its address in parentheses, without `utm_source`, and drops
   a marker whose address the stream did not give.

The turn is complete when the stream ends with `[DONE]` or a finished assistant
message. A stream that ends otherwise fails, even with partial text, and is not
sent again. A proof-of-work challenge without a seed or a hex difficulty fails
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

On 2026-12-20 this Worker was run through its adapter on two operator Accounts:
each answered in `auto`, reported model `gpt-6`, and returned a conversation ID,
with the proof-of-work token alone. A later turn on the first Account ended its
stream with a finished assistant message and `[DONE]`. These are single
end-to-end runs, not continuous qualification.

On 2026-12-20 a turn in `gpt-6-thinking` with `thinking_effort: extended` (the
picker's High) was served as `gpt-6-thinking`, reported the same effort, and sent a
`reasoning_recap` message ("Worked for a couple of seconds") before the answer.
The recap is not part of the answer. Two such turns took 3.6 and 6.6 seconds.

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
signed in.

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

The stream must end with the status `FINISHED`. A WAF challenge
(`x-amzn-waf-action`) fails the Attempt without solving it, 401, 403 and the
codes 40002 and 40003 report `signed-out`, and 429 reports `quota`. The model the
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
credential.

The turn is a Connect stream (`application/connect+json`) to
`ChatService/Chat` with the website's search tool on. A mode is a Chat model's ID
with an optional reasoning effort after a colon (`none`, `low`, `high`, `max`):
`k28-instant`, the default, and `k28-instant:low`, which thinks before it
answers, were run on a free Account on 2026-12-21. An agent model (an ID that
contains `agent`) spends the Account's monthly credits and is refused. Kimi's
Deep Research is a separate assistant, not a model, and this row does not call it. The answer is the text blocks of
the reply, without the thinking blocks; each `<REF>…</REF>` citation is written
as the addresses of its search results in parentheses, or dropped when the
stream gave none. The turn is complete when the message reports
`MESSAGE_STATUS_COMPLETED`; a stream that ends otherwise fails. After the turn
the Worker deletes the chat it created (`DeleteChat`), whatever the end.

`unauthenticated` reports `signed-out`; `resource_exhausted` and a usage or rate
limit reason report `quota`; another error fails the Attempt with its message.
The message and envelope shapes agree with
[kimi-chat's protocol notes](https://github.com/paceyw/kimi-chat) (MIT); no code was taken from it.

## OpenAI-compatible endpoint

The `openai-compatible` row sends each turn as one `POST <endpoint>/chat/completions`
with `stream: true`, the Account's exact model and the step's text as one user
message, authorized by the key its `tokenRef` names. It is for a gateway on this
machine, such as [OmniRoute](https://github.com/cheaper-inference/OmniRoute), or a
Provider's own API: free tiers and subscriptions only, under
[ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md). System
chooses the Account; the gateway carries the turn on the connection the Account
pins, with no combo or fallback of its own. Every request sends `x-omniroute-no-log`,
`X-OmniRoute-No-Cache` and `x-omniroute-no-memory` as `true`; an endpoint that is not
OmniRoute ignores them.

The answer is the `delta.content` of the streamed `data:` events joined; the last
`model` an event reports is recorded as the reported model, and every
`x-omniroute-*` response header goes into the Attempt's log. The turn is complete on
a `finish_reason` or `data: [DONE]`; a stream that ends otherwise fails, and nothing
is sent again. A 401 reports `signed-out` (the key is refused); a 429 whose error
code or type names a quota reports `quota`; any other refusal, such as a rate limit
or a gateway's 502, fails the Attempt and leaves the Account usable. Cancelling the
Attempt aborts the request and its stream.

## Muse

The `muse-website` row reaches [muse.ai](https://muse.ai/), Meta's personal agent,
through the [muse-cli](https://github.com/nikships/muse-cli) command (MIT,
version 0.3.35 read on 2026-12-21), which speaks the muse.ai gateway itself: HTTPS
sign-in, then a Noise-XX WebSocket to the Account's own VM. The package runs it as a
process and takes none of its code. Installing it is in the
[setup guide](../../docs/operations/setup.md#a-muse-account).

A turn makes a home of its own in the system's temporary directory, writes the
credential there as `~/.config/muse-cli/cookies.txt` (mode 600), and runs
`muse-cli` with that `HOME`, `PATH`, `LANG` and the `MUSE_*` variables only:
`session-start` opens a side chat, `send <text> --thread <id> --wait <waitSeconds>`
sends the step's text once and returns the first finished reply,
`history --thread <id> --limit 20 --raw` is then read until the side chat has stayed quiet for
`settleSeconds` with no reply still being written, and `session-delete <id>` deletes
that side chat whatever the end; the home is then removed. The main chat and the
other side chats are never read or touched. The only mode is `auto`: muse.ai picks
the model.

Muse is an agent: its first reply may only announce the work ("Synthesizing the three
investigation reports…") and the answer come in a later message, which `send` does not wait
for. The answer is the side chat's last finished reply after the send, leaving out a message
the agent pushes of its own (one that names itself as the message it answers). A reply still
being written when `waitSeconds` ends fails the Attempt.

A refused login (`auth error`) reports `signed-out`. A send with no reply in time,
a gateway fault, or anything else fails the Attempt; nothing is sent again.
Cancelling the Attempt stops the command. A text longer than one command-line
argument (128 KiB) is refused before anything is sent. Muse acts on whatever apps
the Account has connected, so an Account for System has none.

## Seen on the live website

On Gemini, on 2026-12-20 the Coordinator ran the Worker on three operator Accounts. All
three answered and returned a conversation ID. Node's default response-header
limit rejected the first request with `UND_ERR_HEADERS_OVERFLOW`; allowing
128 KiB passed. The coding CLI prompt produced an answer wrapped in a JSON
block with `status`, `text` and `reason`, prompting the website-specific prompt.
Requested `thinking` was reported as `MODE_CATEGORY_FLASH_LITE`, and `auto` as
`MODE_CATEGORY_FAST`. Requested `pro` did not complete within 3 minutes.
Only `auto` was seen working across the three Accounts. Other modes, including
Deep Research, wait until `auto` is stable and the modes pass qualification.

On 2026-12-21 each new row was run once through its adapter on an operator
Account. DeepSeek answered `chat` in 4.2 seconds and `think-search` in 11.2
seconds with its citations as addresses, and its session was deleted. Kimi
answered `k28-instant` in 2.3 seconds and `k28-instant:low` with search in 44
seconds with its citations as addresses, and its chat was deleted.

The Coordinator then ran one Work per row through a scratch Host. DeepSeek
answered in `search` in 7.2 seconds. Kimi failed in 0.4 seconds as `quota`
before any chat was made: the stream ended with `resource_exhausted`, reason
`REASON_SERVER_OVERLOADED_FOR_FREE_USER`, and the website's paywall named a
five-hour credit limit (`credit_5h_limit`). A free Kimi Account therefore has a
limit over five hours, beyond its monthly credits; how much a turn spends of it
was not measured.
Nothing beyond these observations was measured.

## Known limits

There is no reattach: a Host restart mid-answer sends the step again in a new
conversation. The operator chose temporary chats over reattach (2026-12-20): a
temporary ChatGPT turn cannot be read again by its ID. Gemini turns are temporary
too; whether one can be read again was not checked. DeepSeek and Kimi have no
temporary chat: their Workers delete the chat after the turn, so a turn cut before
the deletion leaves its chat on the Account. There is no provider-native
Deep Research mode, attachment, browser transport, WebChannel, quota reading or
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
them fails as `signed-out`. DeepSeek's page and Qwen's API sit behind WAF
challenges that are not answered either; DeepSeek's API did not challenge on
2026-12-21. A changed private protocol or expired cookies may
stop either Worker. No scheduled live probe or automatic session renewal is
provided by this package.

## Other research websites and clients

[RES-0018](../../docs/research/RES-0018-free-research-websites.md) maps other free
research websites, open-source clients that reuse website sessions, and OmniRoute
as a possible external runtime.
[ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
allows the websites of this package's rows (Gemini, ChatGPT, DeepSeek, Kimi and Muse) and no other, and a Gateway such as OmniRoute under its [Who chooses the Account](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#who-chooses-the-account) rules.

## Direct protocol and browser automation

A browser transport is optional, not planned work. Add it later only if a
provider's route needs a token, a challenge or a feature with no known protocol.

The protocol comes first because it avoids a browser process per Account and its
memory, startup and profile-lock costs. Structured frames carry the conversation
ID, reported mode and failure codes; these are read directly rather than scraped.
The HTTP lifecycle gives exact send-once and cancellation control locally, and a
stand-in server tests those rules in CI without the site. Cancellation does not
prove that the remote website stopped generating.

The cost is a private protocol that can change without notice. Anti-abuse tokens
may need provider-specific handling; the ChatGPT findings and conditional plan
are in [RES-0013](../../docs/research/RES-0013-website-workers.md#chatgpt-c0--2026-12-20).
Cookies come from a browser and can expire or rotate outside this Worker;
a challenge cannot be solved in place. Node's HTTP and TLS fingerprint is not a
browser's; its effect on this route is unverified.

Browser automation lets the real page handle tokens, challenges and cookie
rotation. A person can sign in or solve a challenge in the same profile, and page
features can be reached before their protocol is known. These advantages have
not been qualified in this package. It also needs one browser per Account;
selectors can break with page redesigns, and completion, mode and errors must be
read from the screen. It is slower and harder to test without the site. The
[Attempt records of an earlier website runtime](../../docs/research/RES-0013-website-workers.md#observations-of-an-earlier-website-runtime)
are the browser evidence; no paired speed or memory comparison with this package
has been measured.

The [ChatGPT plan](../../docs/research/RES-0013-website-workers.md#chatgpt)
records when a hybrid would be considered and the required ADR-0006 amendment.

## Tests

```sh
node --test packages/website/tests/*.test.ts
node --test packages/host/tests/boot.test.ts
```

[`gemini.test.ts`](tests/gemini.test.ts),
[`chatgpt.test.ts`](tests/chatgpt.test.ts),
[`deepseek.test.ts`](tests/deepseek.test.ts), [`kimi.test.ts`](tests/kimi.test.ts) and
[`openai-compatible.test.ts`](tests/openai-compatible.test.ts) use a localhost website or
endpoint stand-in, and [`muse.test.ts`](tests/muse.test.ts) a stand-in of the muse-cli
command, with fixed protocol inputs, without contacting
any website. They cover config
rejection, Account registration, text-only requests, streamed readback and
reported model, send-once, unavailable classes, redaction, cancellation and the
Attempts at once an Account allows; `gemini.test.ts` also the sole XSRF retry, and
`chatgpt.test.ts` that the proof-of-work the stand-in issues is genuinely solved
and that no Turnstile or `so` token is computed; `deepseek.test.ts` that the
hash matches SHA3-256 and solves a challenge the website issued, and both new
tests that the chat is deleted after a turn however it ended. The Host test
boots the Profile in a temporary home and checks that every row mounts from its
module. These
tests do not qualify live website behavior.
