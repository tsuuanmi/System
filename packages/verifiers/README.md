---
description: "Reference for the verifiers row: the code.required-checks, release.install-check, research.citation-check and plan.items-check verifier capabilities, for operators, repository authors and maintainers."
kind: "package-reference"
---

# @system/verifiers

## Summary

The `verifiers` Cordis row. It registers four verifier capabilities with `capabilities`
(`code.required-checks`, `release.install-check`, `research.citation-check`, `plan.items-check`) and the Artifact kinds of their criteria
and evidence (`checks@1`, `check-run@1`, `citation-criteria@1`, `citation-check@1`, `plan-items-criteria@1`, `plan-items-check@1`), on the contract of
[ADR-0003](../../docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md) decisions 6-8 and
[ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decisions 12-13. **Injects:** `capabilities`,
`artifacts`, `subprocess` (DSH); it reads `ctx.sandbox` (the `sandbox-local` row) when a check runs. It does not own the
verifier contract, the verdict record or the `.system/checks.yaml` format: `@system/work` does (the controller stores
the `verdict@1`; the format is its [checks-file.ts](../work/src/checks-file.ts)). It does not publish or merge: the
[effects](../effects/README.md) merge queue calls it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

A Workflow step or the merge queue names a verifier capability; the verifier pins its criteria at admission and judges
the exact subject Artifact later. Operators configure the row in the composition; repository authors write
`.system/checks.yaml`; `system update` runs `release.install-check` itself.

### When to choose it

| Capability | Subject | Used by |
|---|---|---|
| `code.required-checks` | a `git-tree`, or a `task` | a Work's checks step, the merge queue's re-check, `satisfied-check` |
| `release.install-check` | a release commit | `system update` (`bin/update.mjs`) |
| `research.citation-check` | a `file` (the Worker's `sources` output) | the Research Workflows |
| `plan.items-check` | a `file` (the Worker's `items` output) | `plan.yaml` |

### Composition

The row in [`packages/bundle/cordis.patch.yml`](../bundle/cordis.patch.yml); the Sandbox row it reads is
`sandbox-local`:

```yaml
- id: verifiers
  name: '@system/verifiers'
```

`Config` (all optional) is described on `Config` in [src/index.ts](src/index.ts):

- `checkEnv` (name to value, names `^[A-Z_][A-Z0-9_]*$`, never `HOME`, `PATH` or `CI`: refused) adds variables such as
  `RUSTUP_HOME` to every check. Each `check-run@1` records the names, never the values, and the Node version, Node path
  and pnpm version the check ran with (Item nodever-1). A `*_HOME` or `*_DIR` name whose path does not exist gives an
  `error` verdict naming it before any check runs ([runbook](../../docs/operations/accounts-and-workers.md)).
- `checkWritable` (a list of `checkEnv` names, default empty; a name not in `checkEnv` is refused) makes those paths
  writable in the Sandbox, e.g. `UV_CACHE_DIR` (Item sbxenv-1). A name whose value is not an absolute path that exists
  gives an `error` verdict naming it. A writable path persists and is shared input to the verdicts of every Work and repository
  (a check can leave a file there that a later check reads), and must hold no program the Host runs. These validations
  (`checkWritable`, the hidden paths, a bind inside a writable one) run only with a Sandbox (`missingEnvPath`, the `*_HOME`/`*_DIR` check, runs without one). A writable path must not be a directory whose programs the Host runs (`RUSTUP_HOME`, a `CARGO_HOME` whose `bin/` holds `cargo`; the checks' own `CARGO_HOME`, [accounts-and-workers](../../docs/operations/accounts-and-workers.md), holds none). The sorted names are in the reuse key (Item sbxenv-2), so a
  pass made while a path was writable is not reused once it is not. `check-run@1` holds `checkWritable` in its schema but
  this release does not write it (Item sbxenv-3, N-1: the release before reads the record strictly; the release after this
  one writes it). A revert to the release before loads a row with `checkWritable` (schemastery keeps a key it does not know; checked on 2026-12-08), ignores it and binds no `checkEnv` path; its reuse keys have no `checkWritable`, so
  passes made under a writable path are not reused there either.
- `maxConcurrentChecks` (default 2) limits the runs at once on the machine, as the Host's check slots (the Account-slot
  mechanism of `@system/work`). A verify attempt waits for a slot. The merge queue's re-check of a merge commit takes
  the same `check:<ref>` slot around its `verify` call, so it counts against the limit and waits too, and a throw releases
  it. A slot lost with its Host is kept until no process has its throwaway `HOME`.
- `namedTestTimeoutSeconds` (default 1800): the bound of each test of `satisfied-tests-v1`, a backstop for a hang.
- `citationInternalHosts` (host names or addresses, empty by default, never set in the Operator's profile): hosts
  `research.citation-check` may fetch although internal (see Internal addresses below).

### The contract (in `@system/work`)

A verifier has a `ref`, a `version`, the subject kinds it `accepts`, and:

- `criteria({capability, name, input})`, called **at admission**: pins the named criteria for that Work as an Artifact,
  or throws to refuse the Work.
- `verify({subject, criteria, ...})`: returns a verdict (`pass`, `fail`, `inconclusive`, `error`), a reason, the subject
  and criteria it judged, and stored evidence Artifact IDs.

The controller, not the verifier, stores the `verdict@1` Artifact. It turns into `error` a verdict about another subject
or other criteria, a `pass` without evidence, unstored evidence, and a subject kind the verifier does not accept. A
verdict about a subject that has since been replaced counts as `stale`, never as a pass.

### `code.required-checks` (version 1)

- **Accepts:** `git-tree`, and a `task` (`checks.yaml` on its own), whose base commit is checked as it is.
- **Criteria:** `.system/checks.yaml` read **from the task's base commit** at admission, stored as `checks@1`. A Worker
  editing that file cannot change the pinned checks. No file, or an invalid one, refuses admission. A file holds up to
  40 checks (`afterInstall` up to 20); a release that allows fewer refuses a larger file at every admission, so a raise
  is released before a file uses it. A change that edits the file must leave one the Host can read, at the commit under
  check: else the verdict is `fail`, naming the file and the problem, and no check runs (a deleted file fails the same
  way); the pinned criteria stay the base's.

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

- **Verify:** check out the exact subject commit into a fresh worktree, run each check with a minimal environment
  (`PATH`, `LANG`, a throwaway `HOME`, `CI=1`, and `SYSTEM_CHECK_BASE`, the commit the checks were pinned from, or for a
  release, pinned from itself, the running release it is a change from) through the DSH subprocess service, and store
  one `check-run@1` evidence Artifact per check (exit, signal, timeout, duration, output tails). The checks run in that
  one worktree with one `HOME`, so a later check reuses what an earlier one built (`install` and `build` once, not per
  check); name one check per part so a failure says which part failed. Without `parallel` they run one after another in
  file order; with it, see **Parallel**. `pass` when every check exits 0 and leaves nothing; `fail` when any does not or
  times out (unless the base fails it too, below); `error` when the commit cannot be checked out.
- **Leftovers:** a check that leaves an Xvfb or Chrome running fails, naming it (`left running: Xvfb pid 123`, also in
  the `check-run@1`'s `leftovers`): after each check the processes of this user named Xvfb or Chrome whose environment
  has the check's `HOME` are killed.
- **The base fails it too** (df-25, basetip-1): when a check fails on the change, the checks are run again by name on the
  base's tip when checking a merge, else on the base commit the checks were pinned from (not the parent of a further
  attempt, which is the failed change; a second worktree, the same `HOME`), in file order up to the last check that
  failed, so `install` and `build` run there too.
  When **every** check that failed on the change also fails on the base, the verdict is `inconclusive`, the reason says
  `<check>: the base fails it too (base <commit>)`, and the evidence holds the `check-run@1` of both runs (the change's
  first). A check that passes on the base keeps `fail`.
- **One re-run first** (sc-13): before that verdict, the failing checks run once more, on the change and then on the
  base (the base again with its prerequisites), because load, not the change, often fails a check. The change passing
  now gives `pass` (the result carries `flaky: { checks }`, the one encoding the record's readers use; the reason also
  names the first failure, for people); the base passing now while the change still fails gives `fail`; only a check
  still failing on both is `inconclusive` (`also on a re-run once`). The evidence holds every run in order: change,
  base, change, base. When all four runs of every such check have the same exit code and signal, none timed out, and the same
  output signature (i-38: the SHA-256 of the last 20 lines with the run's own directories removed and every digit dropped,
  kept in memory and only compared for equality), the verdict is `base-broken`: `failure: { kind: 'check', check, cause:
  'base-broken' }`; any other case stays `load`. The bound is one re-run per verdict. A subject that is the base itself is not run twice. A check
  that fails twice on the same change (`retry.rerunUnchanged`, sc-9) is also recorded `inconclusive`, with both runs'
  evidence. An `inconclusive` verdict does not reopen `implement` (retry `onFail` fires on `fail` only): the Work is
  held for an operator Approval before `publish`; approve lets it publish and merge, deny fails it.
- **Node** (`nodeBin` in [attempt/src/node.ts](../attempt/src/node.ts), PROP-0007 decision 3; a Worker's `PATH`
  gets it too, fl-3): when the commit's `package.json` has `engines.node`, a Node that satisfies it goes first on the
  checks' `PATH`: the Host's own, else the newest under `~/.nvm/versions/node`, as `system` looks; none is an `error`
  verdict. Whatever Node the Host's `PATH` starts with no longer decides.
- **Reasons** (decision 4): a check that failed under Node's test runner is one line,
  `<check>: <file> "<test>": <first error line>`, read from the runner's `failing tests` summary. A check runs under
  `timeout -s INT`, so on its time limit the runner prints what it was running:
  `<check>: timed out after <n> s while running <file> "<test>"`. Other commands keep `<check> (exit <n>)`. Several
  failures are joined by `; `.

### Events

(ct-1) A check with `on:` (a non-empty list of `pull_request`, `merge_group`, `release`, as GitHub Actions' `on:`; any
other name is refused at admission) runs only on a verification of one of those events; a check without it runs on every
event. The event comes from the request, never from a check's name: `VerifyRequest.event` when the caller sets it (the
merge queue's re-check is `merge_group`), else the criteria's (`repo-checks-release-v1` is `release`, every other
criteria `pull_request`, so a Work's checks step is `pull_request`). `system update` submits the release check with
`repo-checks-release-v1` when the running release's `checks-file.ts` (`@system/work`) knows that name, and `checks.yaml`
(`pull_request`) otherwise, so an older Host is never sent a name it refuses. `on:` combines with `paths` (both must
select the check), a check that failed earlier in the Work runs again, and `install` and `build` still run when a later
check chosen needs them. A run where no check is chosen is `inconclusive`. Which checks each event runs is
[ADR-0014](../../docs/decisions/ADR-0014-checks-in-tiers-by-event.md) decision 2.

### Merge

(ADR-0027 decisions 1 and 3, Item speed-3) A verify step with `merge: true` (`integrate.yaml`'s `checks`, the step before an effect that merges) judges the
change merged with the base's current tip, not the change alone. The verifier fetches the base (the Batch branch the Task names, else the integration
branch of `.system/repository.yaml`), builds the same merge the publish step builds (`mergeTree` of `@system/git`: a commit whose parents are the tip, then
the change), stores it as a `git-tree` Artifact whose parent is the tip and puts that Artifact first in the verdict's evidence; every check runs on that
commit, so a check-run's `commit` is the merge commit. The verdict's subject stays the change, which is what the effect step requires a `pass` on.
The checks are those of the step's event **and** of `merge_group`, so a Work's checks step also runs `smoke-full`, `upgrade` and `install-guide` where
their `paths` select the files the merge changes against the tip (`.system/checks.yaml` keeps `upgrade` and `install-guide` to the install, Host and update-path files for that reason).
A base that has not moved after the change (its tip is an ancestor of the change) or a repository with no remote is checked as it is, but still on both tiers: a change to be merged never skips the `merge_group` checks that select its files (i-11); a step without `merge` runs the step's event alone. A conflict is a
`fail` with `failure.kind: conflict`, naming the files; the result's `base` is the Artifact of the tip, recorded on the `verified` event, and the Worker
step the Workflow's `retry.onFail` names is reopened on that tip with its previous change, as a refused publish does.

### Paths

(decision 5) A check with `paths` (globs, as GitHub Actions' `paths` filter, matched by `path.matchesGlob`) runs only
when `git diff --name-only <base> <subject>` names a file they include: the patterns are read in order and a `!` pattern
excludes, as in GitHub Actions (the last pattern matching a file decides; `['packages/**', '!**/*.md']` skips a README,
`['!**/*.md', 'packages/**']` does not). The change is the union of two diffs: from the commit the checks were pinned from (the base) to the
subject, and, when the subject names a `parent`, from that parent to the subject. So a reopened step's second attempt is
selected by everything it changed since the base, as well as by its own delta over the previous attempt. A check that
failed in an earlier verdict of the same verify step in the Work (`VerifyRequest.earlier`, the evidence IDs of its
non-pass verdicts) runs again whatever the diff selects, marked `(failed earlier)` in the reason. A commit checked as it
is (`checks.yaml` on its own) runs every check. A skipped check has no `check-run@1`. The verdict's reason lists what
ran, with its time, and what was skipped: `run: docs 0.4 s, unit 38.0 s; skipped: smoke`.

A file that defines a stored schema (a `domainTable` or `registerKind` argument) must be in the `upgrade` paths, and every file tsconfig.json includes in the `typecheck` paths: `packages/testing/tests/checks-paths-guard.test.ts` fails otherwise.

### Parallel

(Item chk-par-2; `make -j <n>`, with GitHub Actions' `needs` for the order) The top-level `parallel: <n>` (an integer
from 1 to 16, pinned in `checks@1`; a file without it, and an older pin, runs one check at a time) runs up to `n` checks
at once in the one worktree and `HOME`. The only order kept is the setup checks' (those with `setup: true`; a file with
no `setup` key at all keeps the names `install` and `build` as setup, a compatibility path that goes once DNA's checks
file declares `setup:` and `reads:`, DNA Item scripts-1): a check starts once every setup check before it in the file
has ended, passed or not, so the checks before the first setup check start with
`install`, `build` waits for `install`, and every later check waits for `build`; of the checks ready, the first in the
file starts first. Any other dependency between checks is the file's to avoid: set `parallel` only when the checks after
the setup checks write nothing another reads.

What does not change: a failing check stops no other one, the `check-run@1`s are stored and listed in file order
whatever order the checks end in (so the evidence and the reason read as they did), each check keeps its own timeout,
the keys of reuse are the same, and the base run and the one re-run (above) use the same width and keep their order:
change, base, change, base. Each check is given `SYSTEM_CHECK_NAME` (its name); with checks side by side the leak sweep
after a check kills only the Xvfb or Chrome whose environment has both the `HOME` and its name, and one more sweep after
all of them kills what lost the name, which fails the verdict (`left running by checks run at once, no check named:
...`). The width is the file's, not the Host's: whether checks can share the worktree is a property of the repository's
checks, and the load on the machine is already bounded by `maxConcurrentChecks` (verifications at once) and the
CPU-pressure admission of `@system/work` (psi-1). A new key reaches a repository's file only in a release after the one
that knows it (Escaped defect 7, `criteria-pins.test.ts`).

### Reuse

(Item chk-reuse-1) A check that is not a setup check and whose inputs are byte-identical to an earlier pass is not run
again. The key (stored as `key` in the `check-run@1`) is the sha256 of the check's definition (name, `run`,
`timeoutSeconds`, `paths`), the `checkEnv` names, the toolchain (`node --version` on the checks' `PATH` and
`packageManager` of the commit's `package.json`) and the git tree entries of the files its `paths` select (all files
without `paths`), plus every `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml` when the file has a setup check.
It holds neither the commit ID nor the event (Item inst-1): `on` selects whether a check runs, not what it computes,
so a `release` run reuses a `merge_group` pass on another commit whose selected files are the same.

The exceptions are declared, never guessed from the text of the check. A check with `reads: [base]` has a result that
depends on the history from the base to the commit (the changed files, the commits' trailers, the commits gitleaks
scans), so its key also holds the base and the commit IDs and it is reused only for the same pair. Likewise a check with
`reads: [release]` (the `upgrade` rehearsal's last release) has in its key the last release's commit (`origin/main`,
else `main`, in the repository now), so its pass is not reused once the release moved. A check that reads either
without declaring it is not seen: its pass is reused while its selected files are the same. Compatibility, removed in
the release after the one that ships `reads:`: a file where no check has a `reads` key keeps the old scan (a check whose
`run`, or a file of the commit its `run` names, contains `SYSTEM_CHECK_BASE` reads the base, `origin/main` the release).

Only a check run with exit 0, no timeout and nothing left running, held as evidence by a `pass` verdict of this
verifier, is reused; a failure never is. The reused run is the verdict's evidence and the reason reads
`unit pass (reused <verdictId>)`. Setup checks are never reused (they make `node_modules` and `dist`); they run only
when a later check still runs. `satisfied-tests-v1` always runs in full. Finding the run reads every `check-run@1` and
`verdict@1` record (`Artifacts.idsByKind`).

### Criteria names

(df-26) The name a verify step gives is pinned in `checks@1`. These are the only ones; any other name refuses the Work
at admission, naming it.

- `repo-checks-v1`: the rule above.
- `repo-checks-v2` (`checks.yaml`): v1, except that a run where no check ran, every one limited by `paths` the change
  does not touch, is `inconclusive`: "no check ran: every check in .system/checks.yaml is limited by paths the change
  does not touch". Earlier pins keep v1.
- `repo-checks-release-v1`: v2 on the event `release` (ct-1), written by `system update`.
- `satisfied-tests-v1` (ro-15, `develop.yaml`'s `satisfied-check`): the same pinned file, but only the setup checks,
  then
  exactly the tests of the input `tests`, one `<test file> "<test name>"` per line, each run as `node <file>` with that
  name; a test that matches nothing fails; each test is bounded by the verifiers row's config
  `namedTestTimeoutSeconds`, default 1800, a backstop for a hang.

A `red:` key in a check is accepted and read by nothing (DNA's checks file still has it, and so do the `checks@1` pinned
from it); it goes with DNA's Item that drops it.

`gates:` (Item gate-1): top-level globs of `.system/checks.yaml` naming paths whose change the merge queue holds for the
Operator's Approval ([effects README](../effects/README.md)). The verifier ignores it. This repository's own list is
`.system/checks.yaml`, `.github/workflows/**` (Item gate-2) and the layer table `scripts/tests/package-layers.test.ts`
(ADR-0025).

### `release.install-check` (version 1)

Item fl-5. Runs the `afterInstall` list of `.system/checks.yaml` at a release commit (criteria `install-check-v1`,
pinned from that commit as `checks@1`) with the install's current release `packages/app/bin` (else its root `bin`) first
on PATH, in a worktree of the commit. `pass` when every command exits 0, `fail` naming each failed check, `error` when
the commit cannot be checked out; evidence is one `check-run@1` per command. Used by `system update` (bin/update.mjs),
which writes the Workflow itself: no file under `workflows/` pins it (Q0). This repository's own list is Item fl-6
(doctor, workers, status, bootstrap, mcp; the last runs `scripts/mcp-probe.mjs`).

### The Sandbox (Item sbx-6)

The checks of `code.required-checks` run through `ctx.sandbox.confine` (`src/confine.ts`) with the policy builder of an
Attempt (`attemptPolicy` of runtime-cli): the check's scratch directory (its worktrees and its `HOME`) is writable with
the repository's git directory, the directory that holds the passwd home (`/home`, ADR-0032) and `$DSH_HOME/system` are hidden, the toolchain on PATH is read-only (with the exec-path and templates of a git installed under the home, Item sbxgit-1),
the network is kept. A Sandbox that is not mounted, cannot start or reports an `enforcement` other than `full` makes the
verdict `error` with cause `load`; a check never runs unconfined. Each `checkEnv` value that is an absolute path that
exists (a directory or a file) is bound too (Item sbxenv-1): read-only, unless its name is in `checkWritable`. A value
is read by its real path (the Sandbox mounts real paths). `envBinds` (`src/confine.ts`) resolves each value once, before the checkout, and gives the binds (each a
directory or a file as it was then) and the resolved environment (a link value is given to the check as the real path `envBinds` bound, since the link's own path does not exist in the Sandbox), or the first value refused as `NAME=value`; `confine` binds that list as given and resolves nothing again.
- Bound: a value that resolves to a real path outside the hidden paths, read-only, or writable when its name is in `checkWritable`. A path named twice is bound once.
- Refused before the checkout (an `error` verdict naming `NAME=value`, from `envBinds`):
  - a `checkWritable` name whose value would be left unbound as a read-only one (the hidden paths below; `tmpdir()` and a directory holding it since `sbxenv-8`);
  - a value whose real path lies in `$DSH_HOME/system` or the install directory (`installDir()`);
  - any bind, read-only or writable, whose real path lies in another bind that is writable.
- Refused at each check (cause `load`, naming `NAME=value`, from `confine`):
  - a bind that lies in a writable root of the policy (the check's workspace, the repository's git common dir);
  - a writable bind that holds a writable root of the policy;
  - a writable bind that holds or lies in a read-only root of the policy, named in the message with `NAME=value`. `attemptPolicy` makes read-only: the PATH entries, the link targets of them that leave them, the `lib` beside each, the interpreter of a `#!` script and the directories it names, the git `config` and `hooks/`. A writable bind over a toolchain directory, which the release before ran, is refused since `sbxenv-8`.
- Left unbound (as on the release before, except where a bullet says otherwise):
  - a `checkWritable` name whose value is not an absolute path that exists (not refused);
  - a value that is no path that exists (a path list such as `/a:/b`, a directory a check creates: Item sbxenv-4);
  - a read-only value whose real path is the passwd home, `$DSH_HOME/system`, the Host's install directory (`installDir()`: its releases, `bin` and `profile.yml`; ADR-0023), `tmpdir()`, or contains one of them (`$DSH_HOME`, `/home`, `/`, a directory holding `tmpdir()`), since no bind of it can leave the hidden paths hidden;
  - a read-only bind that holds a writable root of the policy (such as a directory holding the verified repository's git common dir).
- A writable file is bound by its inode: a tool that replaces it by rename fails there; bind its directory instead.

A named path, a credential included, is readable by every check, and checks have the network. No tool is named in code: a git installed under the home is reached through `GIT_EXEC_PATH` and `GIT_TEMPLATE_DIR` in `checkEnv`.

`release.install-check` runs outside the Sandbox (Item sbx-7, ADR-0023): its checks are the released code the Operator
approved, and they read the install's `current` link and ask the Host on its socket, which the Sandbox hides. Its `HOME`
is its scratch directory.

### `research.citation-check` (version 8)

- **Accepts:** `file` (the Worker's `sources` output).
- **Criteria:** `citation-criteria@1`: at least 1 source, quotes of at least 8 characters, 20 s fetch timeout, 2 MiB per
  page, and `minConfirmedRatio` (0 to 1, default 0.5), plus `minWordMatch` (0.8) for `citations-v2` to `citations-v5`.
  **`citations-v1` (exact match) was removed on 2026-11-16:** asking for it refuses the Work at admission, naming the
  known criteria; criteria already pinned to it (or to any name but v2, v3 and v4, or without `minWordMatch`) give an
  `error` verdict, never a pass, so a Work pinned to v1 cannot be retried. `work replay` reads events only and keeps
  working.
- **Format:** `{"answered": "full"|"partial"|"none", "sources": [{"id", "url", "quote", "claims": [..]}]}` (`answered`
  is required from `citations-v4` onward); the Research Workflow's step instructions tell the Worker this shape.
- **Verify:** fetch each URL and search its text for the quote, ignoring markup, scripts, entities, Markdown
  code/emphasis
  marks (`` ` ``, `*`, `_`), Markdown link syntax (`[text](url)` reads as `text`), `|` (a table cell separator), case,
  whitespace and a space before `,.;:!?)`, on both the page and the quote. Inline tags (`a`, `span`, `em`...) are no
  word boundary (`(<span>[<a>TCP</a>]</span>)` reads as `([TCP])`); other tags are. Tags are
  markup only in HTML (version 8, Item citetext-1): a page is HTML when its Content-Type is `text/html` or
  `application/xhtml+xml` (type and subtype read with `MIMEType` of `node:util`), or has none or one the parser
  refuses; for any other page, and that source's quote, the script/style, inline-tag and other-tag steps are left out,
  so `a < b ... c > d` stays. One `citation-check@1` evidence
  Artifact records each URL's status and page hash, plus the confirmed ratio and the threshold used.
  - `fail`: a malformed file, too few sources or too-short quotes.
  - `pass`: at least `minConfirmedRatio` of the sources are confirmed.
  - `inconclusive`: fewer are.
  - **A pass can include unconfirmed quotes.** The verdict reason names each one and why ("HTTP 200, quote not found",
    "fetch failed: ..."), and the evidence lists every result, so nothing is hidden.
- **`citations-v2`** (the criteria name picks it).
  - **Criteria:** `minWordMatch` (default 0.8); `minConfirmedRatio` 0.5.
  - **Loose match** (`looseMatch`): page and quote are normalised as above, then split into words (letters and digits,
    so punctuation never matters). A quote is confirmed when at least `minWordMatch` of its words appear in the same
    order within one window of the page's words, a window being the quote's length x 1.5. The search is bounded: a
    window starts only at a page word equal to one of the quote's first `n - ceil(n x minWordMatch) + 1` words (a match
    that good cannot skip more leading words), and the page is capped at 2 MiB. The evidence has, per source,
    `wordRatio`, `readable` and the nearest `passage` of the page (at most 300 characters); the reason names each
    unconfirmed source with its ratio.
  - **Completeness** (`completeness`), when the step gives the `report` as its `verify.inputs` (the Research Workflows
    do; the controller passes it as `VerifyRequest.inputs`): every `[id]` in the report (a Markdown link's text is not
    one) is in `sources`, every source is cited at least once, and every source has a claim. Otherwise `fail`, naming
    the ids.
  - **Fetch:** User-Agent `System-citation-check/1.0 (+https://github.com/tsuuanmi/System)`.
  - **Internal addresses** (Item cite-1; no new criteria version, since what passes is unchanged for public pages):
    `fetchText` follows redirects itself (at most 10) and, before each request, refuses a URL whose scheme is not http
    or https or whose host resolves (`dns.lookup`, every address) to a loopback, private, link-local, unique-local or
    unspecified address (IPv4, IPv6, IPv4-mapped). That citation is unreachable (`fetch failed: internal address`), not
    counted. The `verifiers` row's Config `citationInternalHosts` (host names or addresses, empty by default, never set
    in the Operator's profile) lists hosts that may be fetched anyway;
    [`packages/testing/smoke/verify.test.ts`](../testing/smoke/verify.test.ts) sets it for its 127.0.0.1 site.
- **`citations-v3`** (verifier version 5; v2 is unchanged): v2, except that completeness
  ignores text inside inline code and fenced code blocks when it collects the report's `[id]`s (`?.[1]` in backticks is
  not a citation). `[s1]` in prose still counts, and an id not in `sources` still fails. Quote matching is unchanged.
- **`citations-v4`** (verifier version 6; v2 and v3 are unchanged): v3, except that the
  `sources` Artifact must declare `"answered": "full"` (one of `"full"`, `"partial"`, `"none"`). Missing `"answered"` or
  any value other than `"full"` fails the check, naming the cause.
- **`citations-v5`** (verifier version 7; v4 is unchanged; the Research Workflows use v5): v4, except that a readable
  source whose quote has a word share of 0 (none of its words found in order nearby) gives `fail`, naming the source,
  whatever the ratio. An unreadable source counts neither way; a partial match below `minWordMatch` stays unconfirmed.
  - HTTP 4xx/5xx or a fetch error makes a source unreadable: neither confirmed nor wrong. The ratio is over the readable
    sources; with none readable the verdict is `inconclusive`.
  - **Verdicts:** `fail` for a malformed file or an incomplete report; `pass` when the confirmed ratio of the readable
    sources is at least `minConfirmedRatio`; else `inconclusive`.

### `plan.items-check` (version 2)

- **Accepts:** `file` (the Worker's `items` output of `plan.yaml`).
- **Criteria:** `plan-items-v1`, pinned as `plan-items-criteria@1` at admission as `item-files` from the Task's base commit,
  and the first 12 hex digits of any `intent@1` Artifact in the Task's context. Admission refuses, in one message that
  names `.system/items/`, a missing Task, a Task with no base, or a base that does not track that directory (a tracked
  `.gitkeep` is enough). Version 1 also pinned `status-lines`; those stored criteria and evidence keep their enum value.
- **Verify:** parses the `items` file as a YAML stream of `itemSchema` documents (`item-files`), or, for a stored
  `status-lines` criteria only, as proposed Item lines decoded by [`src/pinned-item-lines.ts`](src/pinned-item-lines.ts)
  (a stored planning output, never a repository `STATUS.md`; readable for as long as the record is stored), refusing syntax errors, schema errors, duplicate IDs, dependency cycles, empty output, or a missing
  or mismatched `intent` when one was pinned. Evidence is `plan-items-check@1`.

### Observable outcomes and failures

A failed or inconclusive Verdict carries `failure` (`@system/work` `failure.ts`): `{ kind: 'check', check, cause? }`
(`cause` is `timeout` or `leftovers`), `{ kind: 'check', check, cause: 'base-broken' }` when the check fails the same way on the change and on its base, or `{ kind: 'load', check }` for any other check the base fails too. The named tests
of `satisfied-tests-v1` run with `--test-reporter=tap` and are named by their check (`<file> "<test>"`). A check's
free-form output is quoted as its tail (the last lines, unfiltered, secrets masked): no reporter glyph or
package-manager noise is parsed or filtered, and no reporter is injected into the check's environment (a NODE_OPTIONS
reporter would reach every node child of the check, such as nested `node --test` runs and the Hosts the smoke tests
start). So a check failure has no `test`, and its class is `change:<check>:`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The row: `Config`, `apply`, registers the Artifact kinds and the three verifiers, provides `verifiers`. |
| [`src/checks.ts`](src/checks.ts) | `code.required-checks` (`requiredChecks`), the `checks@1` and `check-run@1` kinds, `pinChecks`. |
| [`src/check-plan.ts`](src/check-plan.ts) | `planChecks` (which checks run) and `decide` (the base and one-re-run decision, the two re-runs injected); both pure. |
| [`src/check-reuse.ts`](src/check-reuse.ts) | `reuseIndex`: the reuse keys, one index of earlier passes per verify. |
| [`src/check-run.ts`](src/check-run.ts) | `runCheck`: one check run, the leftovers sweep, the dependency order, the throwaway directory of an attempt. |
| [`src/satisfied-tests.ts`](src/satisfied-tests.ts) | `satisfied-tests-v1`. |
| [`src/install-check.ts`](src/install-check.ts) | `release.install-check`. |
| [`src/citations.ts`](src/citations.ts) | `research.citation-check`: fetch, loose match, completeness, the internal-address refusal. |
| [`src/plan-items.ts`](src/plan-items.ts) | `plan.items-check`: parse and validate `plan.yaml`'s `items` output (`item@1` YAML stream; stored `status-lines` criteria still verify). |
| [`src/pinned-item-lines.ts`](src/pinned-item-lines.ts) | The decoder of a stored `status-lines` planning output for criteria pinned before i-28. |
| [`src/confine.ts`](src/confine.ts) | A check in DSH's Sandbox (`confine`, `SandboxRefused`). |
| [`src/checkout.ts`](src/checkout.ts) | The scratch directory and worktree of one verification, shared by the two code verifiers. |
| [`src/reasons.ts`](src/reasons.ts) | The one line saying why a check failed; re-exports `nodeBin` and `satisfies` of `@system/attempt`. |

`package.json` exports `.` and `./checks`.

### Tests

Both verifiers against real git repositories, a local HTTP server and the real Artifact store over in-memory tables
([tests](tests/README.md)). `tests/sandbox.test.ts` runs a check under real bubblewrap (a Sandbox not mounted or below
`full` is an `error` of cause `load`; an `afterInstall` check runs outside it, sbx-7); `tests/criteria-pins.test.ts`
guards the pinned criteria names (Escaped defect 7). The booted profile is covered by
[packages/testing/smoke/verify.test.ts](../testing/smoke/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0003](../../docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md) — Artifact IDs and the
  verification contract (decisions 6-8).
- [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) — MVP-0 operating decisions 12-13.
- [ADR-0014](../../docs/decisions/ADR-0014-checks-in-tiers-by-event.md) — which checks each event runs.
- [Artifact verification](../../docs/architecture/artifact-verification.md) — the verification architecture.
- [effects](../effects/README.md) — the merge queue that re-checks a merge commit and holds gate paths.
- [work checks-file.ts](../work/src/checks-file.ts) — the `.system/checks.yaml` format, schema and parser.
- [Accounts and Workers runbook](../../docs/operations/accounts-and-workers.md) — `checkEnv` paths and check slots.

-----

<a id="model-experience"></a>
## Model Experience

### Indirect consumer

Nothing directly: the verifiers never prompt a model. A verdict reason, such as `<check> (exit <n>)` or a failing test
line, reaches a Worker only when a step lists the verify step in `retry.onFail` and the controller reopens it with the
reason as input; `@system/work` and [workflows](../workflows/README.md) own that text.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Web as it is now** — `research.citation-check` reads the web at verification time. It never proves what the Worker
  read (that needs the System `fetch` tool, MVP-1) and does not check claims against quotes.
- **DNS rebinding** — a host that changes its answer between the lookup and the request is not covered by the
  internal-address refusal.
- **`red:` key** — accepted and read by nothing until DNA's Item drops it.
- **Compatibility paths** — the implicit `install` and `build` setup names, and the `SYSTEM_CHECK_BASE` scan for reuse
  when no check has `reads:`, go in the release after the one that ships `reads:` (DNA Item scripts-1).
