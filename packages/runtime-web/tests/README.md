# @system/runtime-web tests

Two sets. `corepack pnpm test` runs every `*.test.ts` that starts no browser, with `SYSTEM_NO_BROWSER=1` (any launch of Chrome or Xvfb throws at once). `corepack pnpm test:web` runs the files listed in the `web` set of [scripts/test-sets.json](../../../scripts/test-sets.json): they start a headed Chrome on a private Xvfb, against a fake site, with no network and no account (a Chrome that cannot start fails them, see [test support](../../testing/support/README.md)). [web-check-guard.test.ts](web-check-guard.test.ts) fails for a listed file that does not use the headed helper, so a logic-only test goes in a `*.unit.test.ts` file. A test that needs a browser belongs in `web`; one that needs none must run under `SYSTEM_NO_BROWSER=1`.

## Without a browser

- [accounts.test.ts](accounts.test.ts): the row's config through `apply` (listing, capabilities and tiers, the Workers it registers, `sites`, `maxConcurrentAttempts`, `models`, `url`, `timeouts`, `profileDir`) and what a refused Account looks like.
- [health.test.ts](health.test.ts): the circuit breaker of an Account (WW6d): what a failure means, the transitions, attempts that ran at once, the notices, the state file across a restart, and routing that skips a quarantined Account.
- [logic.unit.test.ts](logic.unit.test.ts): the pure parts of the Worker: the outputs of an answer (`parseBlocks`, `fillOutputs`), the prompt, the error of a response (`askError`, `failureOf`), cookies, launch flags and profile preparation.
- [clocks.unit.test.ts](clocks.unit.test.ts), [site-text.test.ts](site-text.test.ts), [progress.test.ts](progress.test.ts): the clocks and Chrome lookup; the Site's text living in its map and nowhere in `src`; a wait that is not cut while there is progress.
- [session.unit.test.ts](session.unit.test.ts), [procedures-map.test.ts](procedures-map.test.ts), [ui-engine.unit.test.ts](ui-engine.unit.test.ts): the browser session on a stand-in (its end with the row included), the UI map format, and two pieces of the UI engine.
- [sign-in-close.unit.test.ts](sign-in-close.unit.test.ts): a Chrome that hangs while closing never hangs a sign-in: the close is bounded by the `close` clock and the Chrome is killed.
- [subprocess.unit.test.ts](subprocess.unit.test.ts), [no-browser.test.ts](no-browser.test.ts): the display and remote sign-in spawn through the DSH subprocess service; `SYSTEM_NO_BROWSER=1` refuses every launch.
- [canary-report.unit.test.ts](canary-report.unit.test.ts): the report of `bin/web-canary`, on a fake `system`.

## With a browser (`web`)

- [procedures.test.ts](procedures.test.ts): the Procedures that login, recheck and every attempt run: a late mode switch, a session that ends or a challenge while the mode is verified, the logged-out shell, the Site's error page, the redacted diagnostics, an editor that rewrites a paste, a code block without its label. [conformance.test.ts](conformance.test.ts) runs the whole contract ([conformance.ts](conformance.ts)) on three Sites; [attempt-gemini.test.ts](attempt-gemini.test.ts) is one whole attempt on the Gemini map (a model chosen, two unnamed blocks read in order, and a broken send or done binding failing it).
- `attempt-*.test.ts` (one file split so the runner runs them in separate processes, shared helpers in [attempt-support.ts](attempt-support.ts)), [session.test.ts](session.test.ts), [site-check.test.ts](site-check.test.ts): the Worker's attempts, the session on a real Chrome and the Site checker.
- [chrome.test.ts](chrome.test.ts) (the Chrome choice and its install, injected installer), [remote-login.test.ts](remote-login.test.ts) (the remote sign-in over a real Xvfb and VNC server, skipped with the reason where there is none).

The fakes: [fake-chatgpt.ts](fake-chatgpt.ts) (System 1's stand-in for chatgpt.com; its options are the scenarios; [serve-fake-chatgpt.ts](serve-fake-chatgpt.ts) serves it from its own process), [fake-other.ts](fake-other.ts) with [fake-other.ui.yaml](fake-other.ui.yaml) (an invented hostile Site), [fake-gemini.ts](fake-gemini.ts) (the page the shipped Gemini map binds), [fake-chatgpt/](fake-chatgpt) (a small page for the remote sign-in).

The booted profile is covered by [chatgpt-web.test.ts](../../testing/smoke/chatgpt-web.test.ts) (the row on, through a real Host) and [web-worker-off.test.ts](../../testing/smoke/web-worker-off.test.ts) (the row off); the website itself by the credential-gated `real-web.test.ts` there.
