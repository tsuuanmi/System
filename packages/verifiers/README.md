# @system/verifiers

The `verifiers` row: two verifier capabilities on the contract of
[ADR-0003](../../docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md)
decisions 6-8 and [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md)
decisions 12-13. **Injects:** `capabilities`, `artifacts`, `subprocess` (DSH); it reads `ctx.sandbox` (the `sandbox-local` row) when a check runs.

## The contract (in `@system/work`)

A verifier has a `ref`, a `version`, the subject kinds it `accepts`, and:

- `criteria({capability, name, input})`, called **at admission**: pins the
  named criteria for that Work as an Artifact, or throws to refuse the Work.
- `verify({subject, criteria, ...})`: returns a verdict (`pass`, `fail`,
  `inconclusive`, `error`), a reason, the subject and criteria it judged, and
  stored evidence Artifact IDs.

The controller, not the verifier, stores the `verdict@1` Artifact. It turns
into `error` a verdict about another subject or other criteria, a `pass`
without evidence, unstored evidence, and a subject kind the verifier does not
accept. A verdict about a subject that has since been replaced counts as
`stale`, never as a pass.

## The Sandbox (Item sbx-6)

The checks of `code.required-checks` and `release.install-check` run through `ctx.sandbox.confine` (`src/confine.ts`) with the policy builder of an Attempt (`attemptPolicy` of runtime-cli): the check's scratch directory (its worktrees and its `HOME`) is writable with the repository's git directory, the passwd home and `$DSH_HOME/system` are hidden, the toolchain on PATH is read-only, the network is kept. An install check's `HOME` is its scratch directory, and the Host's `host.sock` is bound back so `system` can still reach the Host. A Sandbox that is not mounted, cannot start or reports an `enforcement` other than `full` makes the verdict `error` with cause `load`; a check never runs unconfined. `tests/sandbox.test.ts` runs a check that reads a file under `$DSH_HOME/system` (real bubblewrap).

## `release.install-check` (version 1)

Item fl-5. Runs the `afterInstall` list of `.system/checks.yaml` at a release commit (criteria `install-check-v1`, pinned from that commit as `checks@1`) with the install's current release `packages/app/bin` (else its root `bin`) first on PATH, in a worktree of the commit. `pass` when every command exits 0, `fail` naming each failed check, `error` when the commit cannot be checked out; evidence is one `check-run@1` per command. Used by `system update` (bin/update.mjs), which writes the Workflow itself: no file under `workflows/` pins it (Q0). This repository's own list is Item fl-6 (doctor, workers, status, bootstrap, mcp; the last runs `scripts/mcp-probe.mjs`).

## `code.required-checks` (version 1)

- **Accepts:** `git-tree`, and a `task` (`checks.yaml` on its own), whose base commit is checked as it is.
- **Criteria:** `.system/checks.yaml` read **from the task's base commit** at
  admission, stored as `checks@1`. A Worker editing that file cannot change
  the pinned checks. No file, or an invalid one, refuses admission. A file holds up to 40 checks (`afterInstall` up to 20); a release that allows fewer refuses a larger file at every admission, so a raise is released before a file uses it.

```yaml
parallel: 4                  # optional, 1 to 16: checks at once (below); without it, one after another
checks:
  - name: test               # [a-z][a-z0-9-]*
    run: npm ci && npm test  # run with /bin/sh -c in the checked-out commit
    timeoutSeconds: 600      # default 600, no ceiling: a backstop for a hung check, not a budget
    setup: true              # optional: makes what later checks use (node_modules, dist); see Parallel
    reads: [base, release]   # optional: what its result depends on besides its files; see Reuse
    paths: [src/**, '!**/*.md']  # optional globs, `!` excludes: run only when the change touches an included file
```

- **Verify:** check out the exact subject commit into a fresh worktree, run
  each check with a minimal environment (`PATH`, `LANG`, a throwaway `HOME`,
  `CI=1`, and `SYSTEM_CHECK_BASE`, the commit the checks were pinned from, or for a release, pinned from itself, the running release it is a change from) through the DSH subprocess service, and store one `check-run@1`
  evidence Artifact per check (exit, signal, timeout, duration, output tails).
  The checks run in that one worktree with one `HOME`, so a later
  check reuses what an earlier one built (`install` and `build` once, not per
  check); name one check per part so a failure says which part failed. Without
  `parallel` they run one after another in file order; with it, see **Parallel**.
  A check that leaves an Xvfb or Chrome running fails, naming it (`left running:
  Xvfb pid 123`, also in the `check-run@1`'s `leftovers`): after each check the
  processes of this user named Xvfb or Chrome whose environment has the check's
  `HOME` are killed. Leaked ones hold a Worker's pipes and profile (2026-11-07).
  The row's optional config `checkEnv` (name to value, names `^[A-Z_][A-Z0-9_]*$`, never `HOME`, `PATH` or `CI`: refused) adds variables such as `RUSTUP_HOME` to every check; each `check-run@1` records the names, never the values, and the Node version, Node path and pnpm version the check ran with (Item nodever-1); a `*_HOME` or `*_DIR` name whose path does not exist gives an `error` verdict naming it before any check runs ([runbook](../../docs/operations/accounts-and-workers.md)). The row's `maxConcurrentChecks` (default 2) limits the runs at once on the machine, as the Host's check slots (the Account-slot mechanism of `@system/work`): a verify attempt waits for a slot (the merge queue's re-check of a merge commit takes the same `check:<ref>` slot around its `verify` call, so it counts against the limit and waits too, and a throw releases it), and one lost with its Host keeps it until no process has its throwaway `HOME`.
  `pass` when every check exits 0 and leaves nothing; `fail` when any does not or times out
  (unless the base fails it too, below); `error` when the commit cannot be checked out.
- **The base fails it too** (df-25): when a check fails on the change, the checks
  are run again by name on the base commit the checks were pinned from (not the
  parent of a further attempt, which is the failed change; a second worktree, the same
  `HOME`), in file order up to the last check that failed, so `install` and
  `build` run there too. When **every** check that failed on the change also
  fails on the base, the verdict is `inconclusive`, the reason says `<check>: the
  base fails it too (base <commit>)`, and the evidence holds the `check-run@1` of
  both runs (the change's first). A check that passes on the base keeps `fail`.
  **One re-run first** (sc-13): before that verdict, the failing checks run once more,
  on the change and then on the base (the base again with its prerequisites), because
  load, not the change, often fails a check. The change passing now gives `pass`
  (the result carries `flaky: { checks }`, the one encoding the record's readers use; the reason also names the first failure, for people); the base
  passing now while the change still fails gives `fail`; only a check still failing
  on both is `inconclusive` (`also on a re-run once`). The evidence holds every run in
  order: change, base, change, base. The bound is one re-run per verdict.
  A subject that is the base itself is not run twice. A check that fails twice on the same change (`retry.rerunUnchanged`, sc-9) is also recorded `inconclusive`, with both runs' evidence. An `inconclusive` verdict
  does not reopen `implement` (retry `onFail` fires on `fail` only): the Work is
  held for an operator Approval before `publish`; approve lets it publish and merge,
  deny fails it.
- **Node** (`nodeBin` in [agents/src/node.ts](../runtime-cli/src/node.ts), PROP-0007 decision 3; a Worker's `PATH` gets it too, fl-3): when the
  commit's `package.json` has `engines.node`, a Node that satisfies it goes
  first on the checks' `PATH`: the Host's own, else the newest under
  `~/.nvm/versions/node`, as `system` looks; none is an `error` verdict.
  Whatever Node the Host's `PATH` starts with no longer decides.
- **Reasons** (decision 4): a check that failed under Node's test runner is
  one line, `<check>: <file> "<test>": <first error line>`, read from the
  runner's `failing tests` summary. A check runs under `timeout -s INT`, so on
  its time limit the runner prints what it was running:
  `<check>: timed out after <n> s while running <file> "<test>"`. Other
  commands keep `<check> (exit <n>)`. Several failures are joined by `; `.
- **Events** (ct-1): a check with `on:` (a non-empty list of `pull_request`,
  `merge_group`, `release`, as GitHub Actions' `on:`; any other name is refused at
  admission) runs only on a verification of one of those events; a check without it
  runs on every event. The event comes from the request, never from a check's name:
  `VerifyRequest.event` when the caller sets it (the merge queue's re-check is
  `merge_group`), else the criteria's (`repo-checks-release-v1` is `release`, every
  other criteria `pull_request`, so a Work's checks step is `pull_request`).
  `system update` submits the release check with `repo-checks-release-v1` when the
  running release's `checks-file.ts` (`@system/work`) knows that name, and `checks.yaml` (`pull_request`)
  otherwise, so an older Host is never sent a name it refuses. `on:` combines with `paths` (both must select the
  check), a check that failed earlier in the Work runs again, and `install` and `build`
  still run when a later check chosen needs them. A run where no check is chosen is
  `inconclusive`. This repository's `.system/checks.yaml` uses `on:` to run
  the heavy checks (upgrade, install-guide) on `release` only and smoke (core set), lint, secrets and web
  not on `merge_group` (`smoke-full` runs there and on `release`, Item ckt-3); which checks each event runs is
  [ADR-0014](../../docs/decisions/ADR-0014-checks-in-tiers-by-event.md) decision 2.
- **Paths** (decision 5): a check with `paths` (globs, as GitHub Actions'
  `paths` filter, matched by `path.matchesGlob`) runs only when
  `git diff --name-only <base> <subject>` names a file they include: the patterns
  are read in order and a `!` pattern excludes, as in GitHub Actions (the last
  pattern matching a file decides; `['packages/**', '!**/*.md']` skips a README,
  `['!**/*.md', 'packages/**']` does not). A verifier older than this reads `!…`
  as a glob that matches nothing, so it only fails to exclude;
  the change is the union of two diffs: from the commit the checks were pinned
  from (the base) to the subject, and, when the subject names a `parent`, from
  that parent to the subject. So a reopened step's second attempt is selected
  by everything it changed since the base, as well as by its own delta over
  the previous attempt. A check that failed in an earlier verdict of the same
  verify step in the Work (`VerifyRequest.earlier`, the evidence IDs of its
  non-pass verdicts) runs again whatever the diff selects, marked
  `(failed earlier)` in the reason. A commit checked as it is
  (`checks.yaml` on its own) runs every check. A skipped check has no
  `check-run@1`. The verdict's reason lists what ran, with its time, and what
  was skipped: `run: docs 0.4 s, unit 38.0 s; skipped: smoke`.
- **Parallel** (Item chk-par-2; `make -j <n>`, with GitHub Actions' `needs` for the order): the top-level `parallel: <n>` (an integer from 1 to 16, pinned in `checks@1`; a file without it, and an older pin, runs one check at a time) runs up to `n` checks at once in the one worktree and `HOME`. The only order kept is the setup checks' (those with `setup: true`; a file with no `setup` key at all keeps the names `install` and `build` as setup, a compatibility path that goes once DNA's checks file declares `setup:` and `reads:`, DNA Item scripts-1): a check starts once every setup check before it in the file has ended, passed or not, so the checks before the first setup check (here `docs`, `statusmd`, `secrets`) start with `install`, `build` waits for `install`, and every later check waits for `build`; of the checks ready, the first in the file starts first. Any other dependency between checks is the file's to avoid: set `parallel` only when the checks after the setup checks write nothing another reads (measured for this repository's checks under Item chk-par-1: `typecheck` is `tsc --noEmit`, `lint`, `unit` and `smoke` leave nothing new in the worktree, and the tests use their own temporary directories and Hosts). What does not change: a failing check stops no other one, the `check-run@1`s are stored and listed in file order whatever order the checks end in (so the evidence and the reason read as they did), each check keeps its own timeout, the keys of reuse are the same, and the base run and the one re-run (below) use the same width and keep their order: change, base, change, base. Each check is given `SYSTEM_CHECK_NAME` (its name); with checks side by side the leak sweep after a check kills only the Xvfb or Chrome whose environment has both the `HOME` and its name, and one more sweep after all of them kills what lost the name, which fails the verdict (`left running by checks run at once, no check named: ...`). The width is the file's, not the Host's: whether checks can share the worktree is a property of the repository's checks, and the load on the machine is already bounded by `maxConcurrentChecks` (verifications at once) and the CPU-pressure admission of `@system/work` (psi-1). A new key reaches a repository's file only in a release after the one that knows it (Escaped defect 7, `criteria-pins.test.ts`).
- **Reuse** (Item chk-reuse-1): a check that is not a setup check and whose inputs are byte-identical to an earlier pass is not run again. The key (stored as `key` in the `check-run@1`) is the sha256 of the check's definition (name, `run`, `timeoutSeconds`, `paths`), the `checkEnv` names, the toolchain (`node --version` on the checks' `PATH` and `packageManager` of the commit's `package.json`) and the git tree entries of the files its `paths` select (all files without `paths`), plus every `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml` when the file has a setup check. It holds neither the commit ID nor the event (Item inst-1): `on` selects whether a check runs, not what it computes, so a `release` run reuses a `merge_group` pass on another commit whose selected files are the same. The exceptions are declared, never guessed from the text of the check: a check with `reads: [base]` has a result that depends on the history from the base to the commit (the changed files, the commits' trailers, the commits gitleaks scans), so its key also holds the base and the commit IDs and it is reused only for the same pair. Likewise a check with `reads: [release]` (the `upgrade` rehearsal's last release) has in its key the last release's commit (`origin/main`, else `main`, in the repository now), so its pass is not reused once the release moved. A check that reads either without declaring it is not seen: its pass is reused while its selected files are the same. Compatibility, removed in the release after the one that ships `reads:`: a file where no check has a `reads` key keeps the old scan (a check whose `run`, or a file of the commit its `run` names, contains `SYSTEM_CHECK_BASE` reads the base, `origin/main` the release). Only a check run with exit 0, no timeout and nothing left running, held as evidence by a `pass` verdict of this verifier, is reused; a failure never is. The reused run is the verdict's evidence and the reason reads `unit pass (reused <verdictId>)`. Setup checks are never reused (they make `node_modules` and `dist`); they run only when a later check still runs. `satisfied-tests-v1` always runs in full. Finding the run reads every `check-run@1` and `verdict@1` record (`Artifacts.idsByKind`).
- **Criteria names** (df-26): the name a verify step gives is pinned in
  `checks@1`. `repo-checks-v1` (the rule above), `repo-checks-v2` (`checks.yaml`: v1, except that a run where no
  check ran, every one limited by `paths` the change does not touch, is `inconclusive`: "no check ran: every
  check in .system/checks.yaml is limited by paths the change does not touch"; earlier pins keep v1), `repo-checks-release-v1` (v2 on the event `release`, ct-1, written by `system update`) and
  `satisfied-tests-v1` (ro-15, `develop.yaml`'s `satisfied-check`: the same pinned file, but only
  the setup checks, then exactly the tests of the input `tests`, one
  `<test file> "<test name>"` per line, each run as `node <file>` with that name; a test that
  matches nothing fails; each test is bounded by the verifiers row's config `namedTestTimeoutSeconds`, default 1800, a backstop for a hang) are the
  only ones; any other name refuses the Work at admission, naming it. A `red:`
  key in a check is accepted and read by nothing (DNA's checks file still has it, and so do the `checks@1` pinned from it); it goes with DNA's Item that drops it.

## `research.citation-check` (version 4)

- **Accepts:** `file` (the Worker's `sources` output).
- **Criteria:** `citation-criteria@1`: at least 1 source, quotes of at least
  8 characters, 20 s fetch timeout, 2 MiB per page, and `minConfirmedRatio`
  (0 to 1, default 0.5), plus `minWordMatch` (0.8) for `citations-v2` and `citations-v3`.
  **`citations-v1` (exact match) was removed on 2026-11-16:** asking for it
  refuses the Work at admission, naming the known criteria; criteria already
  pinned to it (or to any name but v2 and v3, or without `minWordMatch`) give
  an `error` verdict, never a pass, so a Work pinned to v1 cannot be retried.
  `work replay` reads events only and keeps working.
- **Format:** `{"sources": [{"id", "url", "quote", "claims": [..]}]}`; the
  Research Workflow's step instructions tell the Worker this shape.
- **Verify:** fetch each URL and search its text for the quote, ignoring
  markup, scripts, entities, Markdown code/emphasis marks (`` ` ``, `*`, `_`),
  Markdown link syntax (`[text](url)` reads as `text`), `|` (a table cell
  separator), case, whitespace and a space before `,.;:!?)`, on both the page
  and the quote. Inline tags (`a`, `span`, `em`...) are no word boundary
  (`(<span>[<a>TCP</a>]</span>)` reads as `([TCP])`); other tags are. One `citation-check@1` evidence Artifact
  records each URL's status and page hash, plus the confirmed ratio and the
  threshold used.
  - `fail`: a malformed file, too few sources or too-short quotes.
  - `pass`: at least `minConfirmedRatio` of the sources are confirmed.
  - `inconclusive`: fewer are.
  - **A pass can include unconfirmed quotes.** The verdict reason names each
    one and why ("HTTP 200, quote not found", "fetch failed: ..."), and the
    evidence lists every result, so nothing is hidden.
- **`citations-v2`** (the criteria name picks it).
  The operator's rule (2026-11-08): the check may be loose; the information must
  be complete and traceable.
  - **Criteria:** `minWordMatch` (default 0.8); `minConfirmedRatio` 0.5.
  - **Loose match** (`looseMatch`): page and quote are normalised as above, then
    split into words (letters and digits, so punctuation never matters). A quote
    is confirmed when at least `minWordMatch` of its words appear in the same
    order within one window of the page's words, a window being the quote's
    length x 1.5. The search is bounded: a window starts only at a page word
    equal to one of the quote's first `n - ceil(n x minWordMatch) + 1` words
    (a match that good cannot skip more leading words), and the page is
    capped at 2 MiB. The evidence has, per source, `wordRatio`, `readable` and
    the nearest `passage` of the page (at most 300 characters); the reason names
    each unconfirmed source with its ratio.
  - **Completeness** (`completeness`), when the step gives the `report` as its
    `verify.inputs` (the Research Workflows do; the controller passes it as
    `VerifyRequest.inputs`): every `[id]` in the report (a Markdown link's text
    is not one) is in `sources`, every source is cited at least once, and
    every source has a claim. Otherwise `fail`, naming the ids.
  - **Fetch:** User-Agent `System-citation-check/1.0 (+https://github.com/tsuuanmi/System)`.
  - **Internal addresses** (Item cite-1; no new criteria version, since what passes is unchanged for public pages): `fetchText` follows redirects itself (at most 10) and, before each request, refuses a URL whose scheme is not http or https or whose host resolves (`dns.lookup`, every address) to a loopback, private, link-local, unique-local or unspecified address (IPv4, IPv6, IPv4-mapped). That citation is unreachable (`fetch failed: internal address`), not counted. The `verifiers` row's Config `citationInternalHosts` (host names or addresses, empty by default, never set in the Operator's profile) lists hosts that may be fetched anyway; `packages/testing/smoke/verify.test.ts` sets it for its 127.0.0.1 site. Unit tests hand `citationCheck(artifacts, { internalHosts, resolve })` a resolver. Not covered: a host that changes its answer between the lookup and the request (DNS rebinding).
- **`citations-v3`** (verifier version 5; v2 is unchanged; the Research
  Workflows use v3): v2, except that completeness ignores text inside inline
  code and fenced code blocks when it collects the report's `[id]`s (`?.[1]` in
  backticks is not a citation). `[s1]` in prose still counts, and an id not in
  `sources` still fails. Quote matching is unchanged.
    HTTP 4xx/5xx or a fetch error makes a source unreadable: neither
    confirmed nor wrong. The ratio is over the readable sources; with none
    readable the verdict is `inconclusive`.
  - **Verdicts:** `fail` for a malformed file or an incomplete report;
    `pass` when the confirmed ratio of the readable sources is at least
    `minConfirmedRatio`; else `inconclusive`.
- **Limit:** this checks the web **as it is at verification time**. It never
  proves what the Worker read; that needs the System `fetch` tool (MVP-1).
  Claims are not checked against quotes.

The `.system/checks.yaml` format (schema, keys, parser, criteria names) is `@system/work`'s [checks-file.ts](../work/src/checks-file.ts); the verifier imports it.
`checks.ts` is the verifier; its parts: `check-plan.ts` (`planChecks`: which checks run; `decide`: the base and one-re-run decision, the two re-runs injected; both pure), `check-reuse.ts` (`reuseIndex`: reuse keys, one index of earlier passes per verify), `check-run.ts` (`runCheck`: one check run, leftovers sweep), `satisfied-tests.ts` (`satisfied-tests-v1`).

Sources: [src/checks.ts](src/checks.ts), [src/citations.ts](src/citations.ts),
[src/index.ts](src/index.ts); tests: [tests](tests/README.md).

`gates:` (Item gate-1): top-level globs of `.system/checks.yaml` naming paths whose change the merge queue holds for the Operator's Approval ([effects README](../effects/README.md)). The verifier ignores it. This repository's own list is `.system/checks.yaml`, `.github/workflows/**` (Item gate-2) and the layer table `scripts/tests/package-layers.test.ts` (ADR-0025).

## Failure fields

A failed or inconclusive Verdict carries `failure` (`@system/work` `failure.ts`): `{ kind: 'check', check, cause? }` (`cause` is `timeout` or `leftovers`), or `{ kind: 'load', check }` when the base fails the check too. The named tests of `satisfied-tests-v1` run with `--test-reporter=tap` and are named by their check (`<file> "<test>"`). A check's free-form output is quoted as its tail (the last lines, unfiltered, secrets masked): no reporter glyph or package-manager noise is parsed or filtered, and no reporter is injected into the check's environment (a NODE_OPTIONS reporter would reach every node child of the check, such as nested `node --test` runs and the Hosts the smoke tests start). So a check failure has no `test`, and its class is `change:<check>:`.
