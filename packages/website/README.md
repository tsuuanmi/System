# Website Workers

This package gives the Profile two text Worker rows, one per provider:
[`@system/website/gemini`](src/gemini.ts) (`gemini-website`) and
[`@system/website/chatgpt`](src/chatgpt.ts) (`chatgpt-website`). Each registers one
text Worker per explicitly listed Account, which spends that signed-in website's
subscription quota using Node's `fetch`. The package owns website session requests
and text readback. It owns no repository, CLI, browser, paid API or sign-in; it
creates no worktree. Work owns routing and Attempt records.

## Boundaries and entry points

[`@system/website/gemini`](src/gemini.ts) exports the `gemini-website` row and its
`GeminiConfig`; [`@system/website/chatgpt`](src/chatgpt.ts) exports the
`chatgpt-website` row and its `ChatgptConfig`. Each exports the config parser used
when the row mounts, and each Account implements [`WorkerPort`](../work/src/ports.ts),
including its `secrets()` (the Cookie header and each cookie value of 20 characters or more, so the Host can
withhold them from anything it publishes; an unreadable credential gives none,
and the call never throws).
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
```

The `chatgpt-website` Account adds one required field, `userAgent`: the browser
User-Agent its `cf_clearance` cookie is bound to. Copy the same User-Agent the
browser sent when the cookies were captured; a mismatch fails as `signed-out`.
Its `ref` is `chatgpt-website/<number>`.

| Field | Meaning and default |
| --- | --- |
| `accounts` | Accounts to register; default `[]`. References must be unique. |
| `accounts[].ref` | Stable `gemini-website/<number>`, starting at 1. Never give a number to a different Account. |
| `accounts[].cookiesRef` | Credential name holding the signed-in browser's complete Cookie header. Required. |
| `accounts[].capabilities` | Default `[brainstorm.idea, brainstorm.synthesis]`. |
| `accounts[].models` | Tier (`economy`, `standard`, `frontier`) to a mode. Default `{ standard: auto }`. A mapped tier adds `tier.<tier>` to the capabilities. |
| `maxConcurrentAttempts` | Whole number of at least 1, default 1: how many Attempts the row's Accounts each run at once. It is the Worker's `WorkerPort.concurrency`; a `run` that starts with that many in flight fails as already running. |
| `accounts[].maxConcurrentAttempts` | The same for one Account; the row's value when unset. Accounts sharing a `cookiesRef` share the smallest limit. |
| `timeoutMinutes` | Positive Attempt time limit, default 15; bounded to Node's timer range. |

On `gemini-website` only `auto` is accepted for every tier. On `chatgpt-website` a
mode is `auto` or a Chat model's slug with an optional thinking effort after a
colon (`min`, `standard`, `extended`, `xhigh`, `max`, `ultra`). The website's own
picker calls `gpt-6-thinking:extended` High and `gpt-6-thinking:standard` Medium
(2026-12-20). The picker pairs no effort with `auto`, so `auto:<effort>` is refused.
A Work-mode slug (ending in `-wm`) is refused: a Work turn spends the
Account's Codex quota, and a website Worker sends Chat turns only. Another value
is refused when the config is read, with an error naming `models`. `auto` asks the
website to select a mode; the returned category or model slug is recorded without
requiring a match. Unknown fields, a duplicate Account reference, and (for
`chatgpt-website`) a missing `userAgent` also stop the row with a named error.
There is no endpoint override in the Profile.

## Cookie credential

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
`userAgent`; Cloudflare's `cf_clearance` cookie is bound to it. Keep any other
credentials already in this file. For further Accounts use `_2` and `_3`, each named
by its own Account entry. The DSH
credentials service resolves the reference anew for every Attempt. No cookie
scanning, browser login, challenge solving or cookie refresh is performed.
When an Attempt reports `signed-out`, sign in again in the browser and replace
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
stream text, including a partial answer on failure. In both rows `usage` holds only
`durationMs`, the time from the Attempt's start to its answer or failure, so
modes can be compared by latency; the website reports no token count or cost,
and none is guessed. Quota readings are unknown and omitted; there is no
`quota()` operation. `settle()` returns
true because no local process outlives an Attempt.

Both rows keep [ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md):
Accounts are explicit, each has at most one active request, and an uncertain
send is never repeated. A 5xx, broken stream, timeout or network failure fails
the Attempt. Non-website errors include the error class, message and cause code
when present, with credential redaction. Requests use a package-local Undici
dispatcher accepting up to 128 KiB of response headers, without a Node flag.
Cancellation aborts the in-flight HTTP request and returns `cancelled`; the
Attempt time limit aborts it and returns `failed`. Neither repeats the turn.
Missing cookies, 401/403 and an HTML or Cloudflare (`cf-mitigated`) challenge
report `signed-out`; a person must sign in again. HTTP 429 and a usage-limit
error report `quota`. The Worker neither solves a challenge nor selects another
Account; the controller owns routing.

The paragraph above is common to both rows. The Gemini row additionally retries
once on an explicit HTTP 400 XSRF rejection, after refreshing the XSRF token,
using the same rejected request body; the ChatGPT row has no retry. The ChatGPT
row's route and its unanswered challenges are described under
[ChatGPT](#chatgpt).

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

## Seen on the live website

On 2026-12-20 the Coordinator ran the Worker on three operator Accounts. All
three answered and returned a conversation ID. Node's default response-header
limit rejected the first request with `UND_ERR_HEADERS_OVERFLOW`; allowing
128 KiB passed. The coding CLI prompt produced an answer wrapped in a JSON
block with `status`, `text` and `reason`, prompting the website-specific prompt.
Requested `thinking` was reported as `MODE_CATEGORY_FLASH_LITE`, and `auto` as
`MODE_CATEGORY_FAST`. Requested `pro` did not complete within 3 minutes.
Only `auto` was seen working across the three Accounts. Other modes, including
Deep Research, wait until `auto` is stable and the modes pass qualification.
Nothing beyond these observations was measured.

## Known limits

There is no reattach: a Host restart mid-answer sends the step again in a new
conversation. The operator chose temporary chats over reattach (2026-12-20): a
temporary ChatGPT turn cannot be read again by its ID. Gemini turns are temporary
too; whether one can be read again was not checked. There is no provider-native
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
them fails as `signed-out`. A changed private protocol or expired cookies may
stop either Worker. No scheduled live probe or automatic session renewal is
provided by this package.

## Research provider landscape

The package currently registers only Gemini and ChatGPT website Workers. The
free-first candidates below are research leads, not Profile rows, integrations,
or claims that their free tiers can be automated. Claude and Perplexity are
intentionally outside this inventory.

| Candidate | Free access and research capability | Current assessment |
| --- | --- | --- |
| [Kimi](https://www.kimi.ai/) | Deep Research is available on the free plan with a limited monthly allowance; usage is measured by token consumption. | **P0 — test first.** A genuine multi-step research mode with cited reports. |
| [Qwen](https://qwen.ai/) | The Qwen website describes itself as free and exposes Deep Research for multi-step internet research and analytical reports. | **P0 — test first.** Confirm the actual account allowance and source/quotation output. |
| [DeepSeek](https://chat.deepseek.com/) | The free chat app offers Web Search and Deep-Think. This is useful research assistance, but is not documented as the same kind of autonomous Deep Research report agent. | **P0 — test as a search Worker.** Do not label it Deep Research without a separate qualification. |
| [Elicit](https://elicit.com/) and [Consensus](https://consensus.app/) | Both have free tiers with limited Research Agent usage and strong scholarly-paper search. | **P1 — scientific research.** Evaluate for literature and evidence reviews, not general web coverage. |
| [Grok](https://grok.com/) | The free plan includes real-time web and X search. | **P1 — search Worker.** Deep research availability on Free is not established here. |
| [Mistral Vibe](https://chat.mistral.ai/) | The Free plan includes limited messages and web searches; long-horizon agents require Pro. | **P1 — search Worker.** Not a free long-running research agent. |
| [NotebookLM](https://notebooklm.google/) | Free users can use source-grounded notebooks (up to 50 sources); Google documents Fast Research for finding web/Drive sources. | **P1 — research companion.** Not equivalent to an unrestricted autonomous web researcher. |
| [SciSpace](https://scispace.com/) | Free access is available with limits for research-paper search, literature review and paper chat. | **P2 — specialist candidate.** Verify Research Agent depth and export limits. |
| [Genspark](https://www.genspark.ai/) | Free accounts receive 100 daily credits subject to a lifetime allowance and have limited agent access. The documented no-cost Free Quota for Deep Research applies to paid plans, not the Free plan. | **Watchlist.** Do not count Deep Research as a reliable free capability. |
| [Meta Muse](https://muse.ai/) | Free with usage limits; can browse the web, work across connected apps and continue tasks in the background. Availability is regional. | **Future account-dependent candidate.** It is a general personal agent, not a dedicated research product. |

See [RES-0018](../../docs/research/RES-0018-free-research-websites.md) for
first-party evidence, source dates, watchlist candidates and qualification gates.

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
node --test packages/website/tests/gemini.test.ts
node --test packages/website/tests/chatgpt.test.ts
node --test packages/host/tests/boot.test.ts
```

[`gemini.test.ts`](tests/gemini.test.ts) and
[`chatgpt.test.ts`](tests/chatgpt.test.ts) use a localhost website stand-in and
fixed protocol inputs, without contacting Google or OpenAI. They cover config
rejection, Account registration, text-only requests, streamed readback and
reported model, send-once, unavailable classes, redaction, cancellation and the
Attempts at once an Account allows; `gemini.test.ts` also the sole XSRF retry, and
`chatgpt.test.ts` that the proof-of-work the stand-in issues is genuinely solved
and that no Turnstile or `so` token is computed. The Host test boots the Profile
in a temporary home and checks that both rows mount from their modules. These
tests do not qualify live website behavior.
