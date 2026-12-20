# Website Workers

`@system/website/gemini` gives the Profile its `gemini-website` row: one text Worker per
explicitly listed Gemini website Account. It spends the signed-in website's
subscription quota, using Node's `fetch`. It owns website session requests and
text readback. It owns no repository, CLI, browser, paid API or sign-in; it creates
no worktree. Work owns routing and Attempt records.

## Boundaries and entry points

The entry point [`@system/website/gemini`](src/gemini.ts) exports the
`gemini-website` row, its `GeminiConfig` type and the config parser used when the
row mounts. Each Account implements [`WorkerPort`](../work/src/ports.ts).
This is layer 2: it imports `work` for that port and the pure shared
[`runtime/prompt`](../runtime/src/prompt.ts) for text-step content. The Host loads
the row through its Profile; this package imports no Host code.

[ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
governs Account isolation, send-once and unavailability.
[RES-0013](../../docs/research/RES-0013-website-workers.md) holds protocol research,
browser observations and the qualification plan.

## The row

The Host includes the row with no Accounts: it mounts but registers no Worker.
An operator's `cordis.patch.yml` replaces the row's whole config:

```yaml
- id: gemini-website
  config:
    timeoutMinutes: 15
    accounts:
      - ref: gemini-website/1
        cookiesRef: GEMINI_WEBSITE_COOKIES_1
        capabilities: [brainstorm.idea, brainstorm.synthesis]
        models: { standard: auto }
```

| Field | Meaning and default |
| --- | --- |
| `accounts` | Accounts to register; default `[]`. References must be unique. |
| `accounts[].ref` | Stable `gemini-website/<number>`, starting at 1. Never give a number to a different Account. |
| `accounts[].cookiesRef` | Credential name holding the signed-in browser's complete Cookie header. Required. |
| `accounts[].capabilities` | Default `[brainstorm.idea, brainstorm.synthesis]`. |
| `accounts[].models` | Tier (`economy`, `standard`, `frontier`) to `auto`, the only accepted value. Default `{ standard: auto }`. A mapped tier adds `tier.<tier>` to the capabilities. |
| `timeoutMinutes` | Positive Attempt time limit, default 15; bounded to Node's timer range. |

Only `auto` is accepted for every tier. Another value is refused when the config
is read, with an error naming `models`. `auto` asks the website to select a mode;
the returned category is recorded without requiring a match. Unknown fields and
duplicate Account references also stop the row with a named error. There is no
endpoint override in the Profile.

## Cookie credential

Sign in to Gemini in a browser yourself. Copy the **value** of the Cookie request
header from a signed-in website request, without the `Cookie:` prefix. Put it in
`.credentials.yaml` in the Host home, readable only by its owner (`chmod 600`):

```yaml
version: 1
refs:
  GEMINI_WEBSITE_COOKIES_1: '<the Cookie header value copied from the browser>'
```

Keep any other credentials already in this file. For further Accounts use
`GEMINI_WEBSITE_COOKIES_2` and `_3`, each named by its own Account entry. The DSH
credentials service resolves the reference anew for every Attempt. No cookie
scanning, browser login, challenge solving or cookie refresh is performed.
When an Attempt reports `signed-out`, sign in again in the browser and replace
that Account’s credential with the fresh complete Cookie header. Keep the same
Account reference; the credentials service reloads the file for later Attempts.
AGX names `__Secure-1PSID`, `__Secure-3PSID`, `__Secure-1PSIDTS` and
`__Secure-1PSIDCC` as core login cookies. Copy the complete header, since the
website may require more. Cookie values are redacted from the model prompt and
all recorded strings, including echoed website responses. Treat the credential
file and browser's login files as secrets.

## One Attempt

Only `produces: text` without a `base` is accepted. Other requests fail before
any website access. The Worker builds a [website prompt](src/prompt.ts) from the
shared [text-step content](../runtime/src/prompt.ts): the step and its instructions,
Memory, Task, earlier texts and evidence, followed by a request for Markdown text.
It includes no working directory, command rules or structured-result instructions.
The Worker sends it as one BG3 GraphQL HTTP subscription in a new conversation,
reads the streamed snapshots, and returns the website's
answer verbatim as `text` (apart from credential redaction). It does not parse
the answer as a CLI's structured final result.

The Worker records the sent prompt, the requested mode separately from the
reported mode in `log`, the reported mode as `model` (requested mode if unknown),
and the `c_…` conversation ID in `summary` and `log`. The log retains received
stream text, including a partial answer on failure. Usage and quota readings
are unknown and omitted; there is no `quota()` operation. `settle()` returns
true because no local process outlives an Attempt.

It keeps [ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md):
Accounts are explicit, each has at most one active request, and an uncertain
send is never repeated. A 5xx, broken stream, timeout or network failure fails
the Attempt. Non-website errors include the error class, message and cause code
when present, with credential redaction. Requests use a package-local Undici
dispatcher accepting up to 128 KiB of response headers, without a Node flag.
Cancellation aborts the in-flight HTTP request and returns `cancelled`; the
Attempt time limit aborts it and returns `failed`. Neither repeats the turn.
The sole retry is one explicit HTTP 400 XSRF rejection, after
refreshing the XSRF token, using the same rejected request body. Missing cookies,
401/403, UNAUTHENTICATED and an HTML challenge report `signed-out`; a person must
sign in again. HTTP 429, RESOURCE_EXHAUSTED and AGX's usage-limit codes report
`quota`. The Worker neither solves a challenge nor selects another Account;
the controller owns routing.

## Protocol and qualification

Ported from [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0),
commit `51f8b9a823f64e67af7345398c587b745d1f6dc0`, under MIT, with the
[license](LICENSE.agx) and source-line attribution in each ported file. The
HTTP route is `chat_http_mode`, not WebChannel. Its subscription endpoint is
on `gemini.google.com`; AGX's `DEFAULT_PA_HOST` and SAPISIDHASH authorization
belong to its other transport and are not sent by `chat_http_mode`.

AGX's mode table remains ported protocol data, not a list of qualified Profile
settings. Provider wire identifiers retain their original spelling.

## Seen on the live website

On 2026-12-20 the Coordinator ran the Worker on three operator Accounts. All
three answered and returned a conversation ID. Node's default response-header
limit rejected the first request with `UND_ERR_HEADERS_OVERFLOW`; allowing
128 KiB passed. The coding CLI prompt produced an answer wrapped in a JSON
block with `status`, `text` and `reason`, prompting the website-specific prompt.
Requested `thinking` was reported as `MODE_CATEGORY_FLASH_LITE`, and `auto` as
`MODE_CATEGORY_FAST`. Requested `pro` did not complete within 3 minutes.
Only `auto` was seen working across the three Accounts. Other modes, including
Deep Research, wait until `auto` is stable, a research Workflow exists and the
modes pass qualification. Nothing beyond these observations was measured.

## Known limits

There is no reattach: a Host restart mid-answer sends the step again in a new
conversation. Reattach by conversation ID is the next Work. There is no Deep
Research, attachment, browser, WebChannel, quota reading or `research` Workflow
support. The build label and query signature are refreshed from the signed-in
page with AGX's pinned fallbacks; these age with website changes. A changed
private protocol or expired cookies may stop the Worker. No scheduled live
probe or automatic session renewal is provided by this package.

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
node --test packages/host/tests/boot.test.ts
```

[`gemini.test.ts`](tests/gemini.test.ts) uses a localhost website stand-in and
fixed protocol inputs, without contacting Google. It covers config rejection,
Account registration, text-only requests, streamed readback and reported mode,
send-once, the sole XSRF retry, unavailable classes, redaction, timeout,
cancellation and one active Attempt per Account. The Host test boots the Profile
in a temporary home and checks that `gemini-website` mounts from
`@system/website/gemini`. These tests do not qualify live website behavior.
