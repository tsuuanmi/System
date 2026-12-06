# @system/runtime-web source

- [index.ts](index.ts) — the Cordis row: validates the Accounts of its own `config.accounts` and registers them as Workers, with their sign-in and recheck. It exports only `apply`, `name`, `inject`, `Config` and the config types.
- [worker.ts](worker.ts) — the Account as a `WorkerPort`: one attempt (the prompt, one `ask`, the outputs, the `conversation@1`), `failureOf` and the tier capabilities.
- [ask.ts](ask.ts) — the core: one request to a Site in the shape of OpenAI's Responses API, one response; `AskErrorCode` lists the failures.
- [turn.ts](turn.ts) — the staged turn through the Procedures; `requireSignedIn` and `enterChat`, which login and recheck run too.
- [prompt.ts](prompt.ts) — the prompt of an attempt in two parts, each output asked for as a labelled fenced block.
- [outputs.ts](outputs.ts) — `fillOutputs` and the parsing of labelled blocks.
- [config.ts](config.ts) — the Account's settings and clocks (`TIMEOUT_DEFAULTS`), and the map on those clocks.
- [sites.ts](sites.ts) — the Site registry: the shipped UI maps and the files of the row's `sites`; nothing names a Site.
- [session.ts](session.ts) — `BrowserSession`: one Chrome and one private Xvfb per Account, a tab per attempt, one composing at a time, a sign-in reserving the whole browser.
- [launch.ts](launch.ts) — Chrome on a profile: prepared profile, headed launch, the profile's lock, killing only a Chrome this process started.
- [chrome.ts](chrome.ts) — which Chrome (`chromePath`, `CHROME_PATH`, a recent system one on `PATH`, the pinned managed one) and its install on first use.
- [display.ts](display.ts) — the private Xvfb every browser runs on, `findXvfb` and `findVnc`.
- [login.ts](login.ts) — sign-in: cookie import, or by hand in a window; the signed-in check.
- [remote-login.ts](remote-login.ts) — the remote sign-in: the private Xvfb through a VNC server and noVNC on 127.0.0.1 behind a token (a port of System 1's remote login).
- [recheck.ts](recheck.ts) — `system workers recheck`: the sign-in, mode and temporary-chat checks in a tab, sending nothing; the only way out of `needs-sign-in` and `challenged`.
- [health.ts](health.ts) — the per-Account circuit breaker: the durable `web-account@1` state, the transitions from attempt outcomes, one notice per change, and the Worker that offers nothing while the Account is not ready.
- [site-check.ts](site-check.ts) — the Site checker and its command line: which bindings of a UI map still hold on the live Site, the models offered and a structure-only snapshot; it sends nothing and repairs nothing.
- [evidence.ts](evidence.ts) — the attempt's `web-evidence@1` record: a stage chain written as it happens.
- [failure.ts](failure.ts) — the Runtime's own failure, carrying the error code of its response.
- [no-browser.ts](no-browser.ts) — `SYSTEM_NO_BROWSER=1` refuses every browser launch, for the default test suites.
- [driver/](driver) — the page logic: the generic Procedures, the UI engine and the map loader (no Cordis row; imported through `driver/index.ts`).

See the [package README](../README.md).
