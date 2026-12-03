# @system/runtime-web tests

Most of these run a real headed Chrome on Xvfb, so `corepack pnpm test` leaves them out; `corepack pnpm test:web` runs them. `test:web` lists only files that start a browser: [web-check-guard.test.ts](web-check-guard.test.ts) (unit) fails for a listed file that does not use `packages/test-support/headed.ts` (or the marker `packages/test-support/browser-test.ts`), so a logic-only test goes in a `<name>.unit.test.ts` file that `corepack pnpm test` runs (web-3a). [chatgpt-logic.unit.test.ts](chatgpt-logic.unit.test.ts) holds the pure tests of the chatgpt Worker (block parsing, prompt, cookies, launch flags and clock, profile preparation, moved from chatgpt-a/b); [canary-report.unit.test.ts](canary-report.unit.test.ts) the report of `packages/runtime-web/bin/web-canary` (moved from `packages/testing/smoke/web-canary.test.ts`).
[no-browser.test.ts](no-browser.test.ts) is the exception: it runs in `test` and shows that `SYSTEM_NO_BROWSER=1` refuses every browser launch.

[chatgpt-a.test.ts](chatgpt-a.test.ts), [chatgpt-b.test.ts](chatgpt-b.test.ts) and [chatgpt-c.test.ts](chatgpt-c.test.ts) (one file split in three so the runner runs them in separate processes at once, web-2; shared helpers in [chatgpt-support.ts](chatgpt-support.ts)) run the `web` Runtime against System 1's
fake ChatGPT site ([fake-chatgpt.ts](fake-chatgpt.ts); scenarios
are its options; the Chrome the Runtime chooses, headed on a private Xvfb; a Chrome that cannot start fails them, see [test support](../../testing/support/README.md)).
Its WW1 tests seed a disposable profile with tabs and relaunch it after a clean close and after a SIGKILL, check the one-working-tab invariant (a late page is closed too), the launch clock (a launcher that never returns, with its Chrome killed, and one that fails), a held profile that is never launched, a launch that fails while another Chrome holds the profile, a close that leaves the process or cannot identify it, a late page that will not close, the stage and limit a timeout names, send attempted against confirmed, and the evidence record of good, failed, cancelled and timed-out attempts. [fake-chatgpt/](fake-chatgpt) is a small page for the remote sign-in tests only.
Every attempt test runs on the generic Procedures, the only page logic (WW2-iv).
[health.test.ts](health.test.ts) (no browser, so it is in `corepack pnpm test`) covers the circuit breaker (WW6d): each transition, a failure of the Host's that leaves the state alone, one notice per change, the state surviving a restart, and routing that skips an Account in quarantine and uses the other; [chatgpt-health.test.ts](chatgpt-health.test.ts) runs it around attempts on the fake site (a sign-in wall, a challenge, a site error and a success, a failed launch) and covers the recheck (passes, fails on a wall or a challenge, a held profile).
[subprocess.unit.test.ts](subprocess.unit.test.ts) shows that the display and the remote sign-in spawn through the DSH subprocess service (`ctx.subprocess`): no `node:child_process` import, an Xvfb spawned through it and gone after `stop`.
[chrome.test.ts](chrome.test.ts) covers the Chrome choice and its install with an injected installer. [remote-login.test.ts](remote-login.test.ts)
runs the remote sign-in against that page over a real Xvfb and VNC server
(skipped with the reason where there is none): the token, the WebSocket reaching
the VNC socket of the whole screen, real pointer input reaching the page, Save,
Cancel, expiry, and that Xvfb, the VNC server and the browser are gone after;
and the failure at once without a VNC server on `PATH`, an attempt on its own Xvfb, Xvfbs started together from one display number, and the refusal
without Xvfb, of an unknown site, a ref that does not fit it and a second slot ([accounts.test.ts](accounts.test.ts)).

The booted profile is covered by [packages/testing/smoke/chatgpt-web.test.ts](../../testing/smoke/README.md) (the row on), [packages/testing/smoke/web-worker-off.test.ts](../../testing/smoke/web-worker-off.test.ts) (the row off: no web Accounts), and the website by the credential-gated `packages/testing/smoke/real-web.test.ts`.

## The page logic (`src/driver`)

[engine.test.ts](engine.test.ts) is System 1's
UI engine spec on `node:test`: map loading and overlay and the readback diff. [driver.test.ts](driver.test.ts) runs the driver's `checkAuth`, `open` (the awaited Chat/Work switch) and `diagnostics` against
[fake-chatgpt.ts](fake-chatgpt.ts), System 1's stand-in for chatgpt.com (its
header lists the live traps it reproduces), in a headed Chrome on a private
Xvfb. [serve-fake-chatgpt.ts](serve-fake-chatgpt.ts) serves the fake from its
own process, for tests that block their event loop. The fake's `modeSwitch`, `modeSwitchDelayMs`, `modeFlipToWorkMs`, `signOutAfterMs` and `challengeAfterMs` reproduce a switch that is late, absent, or changes, and a session that ends or a challenge that appears while it is awaited. The Runtime's attempts are tested by the paragraphs above.

[conformance.ts](conformance.ts) is the Procedure contract as a suite over any map and
fake page; [conformance.test.ts](conformance.test.ts) runs it (headed Chrome, `test:web`) on
[fake-other.ts](fake-other.ts), an invented hostile Site (no temporary chat, no mode switch,
a plain textarea, a status element instead of a Stop button, its error inside the answer, the
code label above the code, a long paste kept as a file chip labelled by its text), and on ChatGPT's map and fake. [procedures-map.test.ts](procedures-map.test.ts)
(unit, no Chrome) is the `ui-map@1.7` schema and validation.
