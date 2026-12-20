# Website Workers

`@system/web/gemini` gives the Profile its `gemini-web` row: one text Worker per
explicitly listed Gemini website Account. It spends the signed-in website's
subscription quota, using Node's `fetch`, without a CLI, browser or worktree.
The website session and private protocol are its trust boundary, separate from
[`runtime`](../runtime/README.md). It implements the existing
[`WorkerPort`](../work/src/ports.ts); Work owns routing and Attempt records.

## The row

The Host includes the row with no Accounts: it mounts but registers no Worker.
An operator's `cordis.patch.yml` replaces the row's whole config:

```yaml
- id: gemini-web
  config:
    timeoutMinutes: 15
    accounts:
      - ref: gemini-web/1
        cookiesRef: GEMINI_WEB_COOKIES_1
        capabilities: [brainstorm.idea, brainstorm.synthesis]
        models: { standard: auto }
```

| Field | Meaning and default |
| --- | --- |
| `accounts` | Accounts to register; default `[]`. References must be unique. |
| `accounts[].ref` | Stable `gemini-web/<number>`, starting at 1. Never give a number to a different Account. |
| `accounts[].cookiesRef` | Credential name holding the signed-in browser's complete Cookie header. Required. |
| `accounts[].capabilities` | Default `[brainstorm.idea, brainstorm.synthesis]`. |
| `accounts[].models` | Tier (`economy`, `standard`, `frontier`) to an AGX mode category. Default `{ standard: auto }`. A mapped tier adds `tier.<tier>` to the capabilities. |
| `timeoutMinutes` | Positive Attempt time limit, default 15; bounded to Node's timer range. |

Modes are `auto`, `fast`, `fast-dynamic`, `thinking`, `pro`, `flash-lite`,
`flash-plus` and `ultra`. These request website categories, not guaranteed model
identities. Unknown fields, unsupported modes and duplicate Account references
stop the row with a named error. There is no endpoint override in the Profile.

## Cookie credential

Sign in to Gemini in a browser yourself. Copy the **value** of the Cookie request
header from a signed-in website request, without the `Cookie:` prefix. Put it in
`.credentials.yaml` in the Host home, readable only by its owner (`chmod 600`):

```yaml
version: 1
refs:
  GEMINI_WEB_COOKIES_1: '<the Cookie header value copied from the browser>'
```

Keep any other credentials already in this file. For further Accounts use
`GEMINI_WEB_COOKIES_2` and `_3`, each named by its own Account entry. The DSH
credentials service resolves the reference anew for every Attempt. No cookie
scanning, browser login, challenge solving or cookie refresh is performed.
AGX names `__Secure-1PSID`, `__Secure-3PSID`, `__Secure-1PSIDTS` and
`__Secure-1PSIDCC` as core login cookies. Copy the complete header, since the
website may require more. Cookie values are redacted from the model prompt and
all recorded strings, including echoed website responses. Treat the credential
file and browser's login files as secrets.

## One Attempt

Only `produces: text` without a `base` is accepted. Other requests fail before
any website access. The Worker imports the shared text-step
[`prompt`](../runtime/src/prompt.ts), sends it as one BG3 GraphQL HTTP subscription
in a new conversation, reads the streamed snapshots, and returns the website's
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
the Attempt. The sole retry is one explicit HTTP 400 XSRF rejection, after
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

[`gemini.test.ts`](tests/gemini.test.ts) uses a localhost website stand-in and
fixed protocol inputs. It does not contact Google. A live run on the operator's
Account is still unqualified and belongs to the Coordinator, as described by
[RES-0013](../../docs/research/RES-0013-website-workers.md).

## Known limits

There is no reattach: a Host restart mid-answer sends the step again in a new
conversation. Reattach by conversation ID is the next Work. There is no Deep
Research, attachment, browser, WebChannel, quota reading or `research` Workflow
support. The build label and query signature are refreshed from the signed-in
page with AGX's pinned fallbacks; these age with website changes. A changed
private protocol or expired cookies may stop the Worker. No scheduled live
probe or automatic session renewal is provided by this package.
