---
id: RES-0048
type: research
status: active
date: 2026-12-12
summary: Review of every System package on 2026-12-12 (six code reviews, five web studies, twenty prototypes on local branches) - the findings that matter, what each prototype showed, the order proposed for Items, and the decisions only the operator can make.
related: [RES-0021, RES-0034, RES-0035, RES-0049, RES-0050, RES-0051, RES-0052, RES-0053, ADR-0002, ADR-0025, ADR-0042]
---

# Overnight review of the System packages, 2026-12-12

**Research as of 2026-12-12; evidence for decisions, not the decisions.** The operator asked for one night of
review: every package, similar projects, many directions tried, prototypes built, to be reviewed together in the
morning. Nothing here is merged. Each prototype is a local branch `proto/<name>` of this checkout (not pushed), with
its tests; each finding names its Anchor in the review it came from. Code Anchors are of `dev` at `be185aa4`.

How it was done: six review agents read the packages (source, not READMEs), five research agents read primary
sources on the web ([RES-0049](RES-0049-fan-out-and-result-handoff.md) to
[RES-0053](RES-0053-parallel-coding-agent-mechanisms.md)), twenty prototype agents each built one idea test-first in
its own worktree, and the calling session checked the strongest claims in the source and re-ran the tests of the
prototypes it could. The six review reports and twenty prototype notes are stored as Artifacts (table at the end).

## What the night showed, in five lines

1. **The measured failure classes mislead.** `load` (23 Works) is set whenever a check also fails on the base; the
   store shows deterministic environment faults, and the pressure figures of this machine read 0.00. `change:unit`
   (30) never names a test. 136 failures had no class at all; a read-time rule classifies all of them.
2. **Three defects the operator has met have a reproduced cause and a fix:** the MCP approval tools that vanish
   after `system update`, clients that die with "the System Host is not running" during a restart, and `plan`
   failing on a repository that is not System.
3. **The class of the two Escaped defects of this week is wider than the two cases.** A guard written tonight found
   14 stored-schema files the `upgrade` check does not select, and every stored schema is strict, so any new key
   breaks a revert.
4. **A Worker can make the Host read any file the Host user can read.** Output capture follows symlinks, outside the
   Sandbox. Confirmed in the source by the calling session; fixed in a prototype.
5. **The first research of 15 parallel questions cannot be joined today.** A Task's context holds at most 16
   Artifacts and each `investigate` gives two.

## Findings by priority

P1 is wrong behaviour or a failure seen in use; P2 a likely defect or a broken rule of AGENTS.md; P3 an
improvement. "Checked" means the calling session read the lines itself.

### Authority and safety

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | Output capture follows symlinks in the Host process: a Worker links `out/<slot>` to any Host-readable file and it is stored as an Artifact. Checked. | `packages/attempt/src/workspace.ts`: "const data = readFileSync(path)" | `attempt-hardening` |
| P1 | The Codex `auth.json` copy-back has the same fault: a Worker can overwrite an Account's stored login. | review runtime-cli, finding 6 | `attempt-hardening` |
| P1 | The Sandbox confines files and processes, not sockets: `connect()` to the user session bus, gpg-agent and the docker socket succeeded from inside (connect only; nothing was executed). The network is open, as documented. | review runtime-cli, finding 2 | none: needs a decision |
| P2 | For `repo.write` the whole git common directory is writable except `config` and `hooks`: a Worker can rewrite refs and the main checkout's index. | review runtime-cli, finding 5 | none |
| P2 | The approval gate over MCP rests on the client's self-declared `clientInfo.name`; ADR-0039 elicitation is accepted and has no code. | review host-mcp-cli | none |

### Reverts and stored records

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | Every stored schema is strict, and the storage domain parses every record when a table opens: one record with one unknown key stops the Host. Seen on 2026-12-11. | `packages/work/src/record.ts` (41 `.strict()`); DSH `storage-domain` `open` | `tolerant-read` |
| P1 | The `upgrade` check does not select 14 files that hold stored schemas (`kinds.ts`, `item.ts`, `operator-records.ts`, `artifacts/src/envelope.ts`, ...). | `.system/checks.yaml` `upgrade.paths` | `selection-guard` |
| P1 | `tools` filters by `paths` though its tests scan every tracked file; `typecheck` omits `scripts/**`, which tsconfig includes. | `.system/checks.yaml` | `selection-guard` |
| P1 | `update --to` never asks whether the release it reverts to can read the store; `doctor --store` re-hashes IDs and folds Works but parses no Artifact against its kind. | review install, finding 1 | none |
| P2 | State is folded again on every read, and the fold calls the Outside classifier: a release that changes that code changes the state of old Works silently. | `packages/work/src/record.ts:453` | none |

### What the operator sees

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | `cause: 'load'` is inferred, never measured. Checked. The store shows `git: 'remote-https' is not a git command` (74 records), `No module named 'encodings'` (41), `Read-only file system` (51). | `packages/verifiers/src/check-plan.ts`: "cause: 'load'," | `base-broken` |
| P1 | A failed unit check never names the test; the README says it does. | `packages/verifiers/src/reasons.ts`: "The failing test is not read from the output" | `junit-test-names` |
| P1 | 136 failures since 2026-12-01 have no class. About 80 are Verdicts whose verifier records no `failure` (the citation verifier still does this), about 34 are attempts with no output, 22 are Worker-reported `blocked`. | prototype note, table of counts | `failure-class` |
| P1 | Signed-out and quota are read by regex over English on the stderr of any failed attempt, a `blocked` one included, so stray text marks a healthy Account. Checked. | `packages/runtime-cli/src/vendor-text.ts`: "const SIGNED_OUT =" | `account-signals` |
| P1 | Cost is unknown for 593 of 1052 Works: only Claude Code reports one. | review runtime-cli, finding 8 | `account-signals` (part B) |
| P1 | A change that fails once while the base passes is `fail` at once and reopens a Worker; one re-run happens only when the base fails too. | review verifiers, finding 5 | none: a decision |

### Host, clients and MCP

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | After the MCP server execs into a new release, the client's listen is not in the SDK's table, so later `tools/list_changed` notices are dropped and the approval tools stay hidden. Reproduced by a smoke test. | SDK server 2.5.0 `StdioListenRouter._subs` | `mcp-relisten` |
| P1 | Clients retry the connection for 3 s; the unit restarts the Host after `RestartSec=5`. Followers of a Work exit 1, the code of a failed Work. Reproduced. | `connectRetryMs`; `packages/install/bin/service.mjs` | `client-restart` |
| P1 | Seven write operations accept a `commandId` and ignore it; the client resends writes after a lost connection. `item.new` then writes a second Item. | review host-mcp-cli, P1-4 | `command-id` |
| P2 | `work.list` over MCP is cut at 32 KiB in key order, not newest first. | review host-mcp-cli, P1-5 | none |
| P2 | A failed upgrade can leave the Host alive with its sockets closed. | `packages/host/src/serve.ts:100` | none |

### Parallel work

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | The Gate compares Item IDs only; the Pass's overlap guard compared words of the human line and so never saw an Item's `files`. `item.new` only warns. The three Items that conflicted on 2026-12-11 (i-7, i-8, i-9) declare three files in common. | `packages/work/src/gate.ts:264`; `packages/schedule/src/pass.ts:118` | `write-set` |
| P1 | A join over 15 branches cannot be made: Task context is at most 16 entries. | `packages/work/src/kinds.ts`: `.max(16)` | `join-manifest` (found it) |
| P1 | One failed branch leaves the joining Item Blocked for ever; the join cannot see which branch gave what. | [RES-0049](RES-0049-fan-out-and-result-handoff.md) | `join-manifest` |
| P2 | A publish conflict reopens the Worker for a full model attempt; no mechanical merge is tried first. | `packages/work/src/next-move.ts:129` | none |

### The Scheduled session

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | Outside failures never count toward the two-failed-Works rule: an Item that fails for an outside cause is submitted again by every Pass. | review install, finding 2 | `pass-reliability` |
| P1 | A Pass that finds the lock held exits 0 and says nothing: a hung Pass silences every later night. | review install, finding 3 | `pass-reliability` |
| P1 | A Pass's report is a `file` Artifact only the journal names; `system status` shows nothing of the last Pass. | review install, finding 4 | `pass-reliability` |
| P2 | The update hold is by pid alone; after a reboot a reused pid can hold every Worker attempt. | review install | none |

### Research and the Website Worker

| P | Finding | Anchor | Prototype |
|---|---|---|---|
| P1 | `plan` names files only System has; `merge` said `dev`. | `packages/workflows/plan.yaml`: "Read the skill item-line (.agents/skills/item-line/SKILL.md)" | `portable-workflows` |
| P1 | A tab that does not close in 30 s ends the whole Chrome and every other attempt of the Account. Checked. | `packages/runtime-web/src/session.ts`: "the whole browser ends, and with it the Account's other tabs" | `web-parallel` |
| P1 | The citation verifier keeps a hash of what it fetched, not the text; `synthesise` fetches again every page the branches fetched. | `packages/verifiers/src/citations.ts` | `source-capture` |
| P1 | `links.json` keeps bare URLs; the link text and its place in the answer are dropped. | review runtime-web, finding 2 | `web-parallel` |
| P2 | Unreadable sources are left out of the citation ratio: 1 readable source of 10 passes. | review verifiers | none |
| P2 | A hung generation ends only at the 6 h backstop: a visible Stop button counts as progress. | review runtime-web, finding 5 | `web-parallel` |

Each review holds more (P3: dead code, compatibility paths with no removal release, duplicated instruction text,
whole-table scans, 1853 `refs/system/artifacts` pins never deleted). They are in the stored reports.

## The prototypes

All are branches of this checkout, based on `ae8491fb` (the tree of `be185aa4`). "Re-run" means the calling session
ran the prototype's own tests again in its worktree and saw them pass. Only `command-id` ran the full `corepack pnpm check`; none ran the
`.system/checks.yaml` checks or the upgrade rehearsal; that is the first thing an Item must do.

| Branch `proto/` | Commit | What it shows | Agent's verdict | Open before Items |
|---|---|---|---|---|
| `attempt-hardening` | `6c796bb4` | `readRegularFile`: `lstat`, `O_NOFOLLOW` open, `fstat`, real path from `/proc/self/fd`; a failed `prepare` removes its worktree; activity by stream offset. Re-run: 44 pass. | as is | whether a refused slot is retryable; the sweep of old worktrees |
| `mcp-relisten` | `1e979f39` | Smoke test `mcprelisten-1` red after 60 s, then green: the transport tells handed listens of later tool-list changes. Re-run: 4 pass. | as is | whether Claude Code opens `subscriptions/listen` at all (not tested with a real client) |
| `client-restart` | `50fddaa1` | Followers wait through a restart; exit 6 when the unit is stopped; exit 1 means only a failed Work. | with changes | a unit `active` that never listens waits for ever |
| `selection-guard` | `95e41c1d` | Three guards (1 s) that fail when `paths` do not cover what a check reads; found 14 files on first run. Re-run: 4 pass. | as is | `tools` unfiltered costs a docs-only Work about 57 s; `.system/checks.yaml` is a Gate path |
| `tolerant-read` | `85f9eb61` | Readers drop unknown keys and report an unknown shape by Work ID; a Work read that way is frozen against writes; writers stay strict. Re-run: 21 pass. | with changes | the Artifact envelope table has the same hole; what the drive does with a frozen running Work; protects only from the release after it ships |
| `base-broken` | `e3ff893e` | Four runs judged by exit code, signal, timeout and an output signature: `base-broken`, `load` only with a pressure figure over a config bound, else `unstable`. No stored schema changed. | with changes | whether `unstable` counts against the Item |
| `junit-test-names` | `2989694d` | The check gets `SYSTEM_CHECK_REPORT`; `unit-affected.ts` writes Node's JUnit report; the reason names file and test. Re-run: 4 pass. | as is | own 140-line reader or the `saxes` dependency; a Host run with the Sandbox on |
| `failure-class` | `8282a608` | Read-time classes from fields the events hold: unrecorded 136 to 0 over the live records. | with writer fixes | the classes say where, not why, until the citation verifier and the no-output path record a `failure` |
| `account-signals` | `13fd88d8` | Typed signals first (`api_retry.error`, `rate_limit_event`); text only for a turn that never finished, and then confirmed by `claude auth status` or `codex login status`. Cost estimated at read time from a config table, kept apart from reported cost. | A as is, B needs prices | real fixtures of the typed events; a price table with its source and date |
| `write-set` | `31cc3828` | One `overlap` rule over declared `files` and `tests` for the Gate, the Pass and `item.new`; directories by trailing `/`. Re-run: 22 pass. | mostly as is | refuse or warn; the Pass must read a Gate refusal as a skip, not a failure |
| `join-manifest` | `501b60cf` | `tolerate: <n>` on an Item, a `join-manifest@1` Artifact per joining Task, `planMaxItems` in repository config. | fix the cap first | the 16-entry context cap; the new keys need two releases |
| `portable-workflows` | `2fb2ba24` | `instructions` may be parts, one of them `{release: <path>}` read from the installed release and pinned; `plan` carries the skill and schema; duplicated text removed. | once the limit is settled | pinned `plan` text is 9.9 KB over the 8 KiB step limit |
| `pass-reliability` | `9612ddaa` | A lock record with `/proc` start time and last progress (`running`, `stalled`); `pass-report@1` and a `lastPass` in `status --json`; a stop after K Works ended by one Outside cause. | three Items, lock first | a new line in `system status` output; the cap is too wide as built |
| `source-capture` | `51179627` | `citations-v6` stores each fetched page as `source-capture@1` with WARC field names; a named capture is checked without a fetch and refused when a Worker forged it. | the storing half now | how the join finds the branches' captures |
| `reference-check` | `ea70e909` | `research.reference-check`: DOI syntax, Crossref existence, title, retraction; a 404 is asked again at `doi.org/ra` because Crossref answers 404 for a DataCite DOI. | scoped differently | sources rarely carry DOIs yet: the prompt comes first |
| `red-first` | `53757dc1` | `red-first-v1`: the change's tests on the base tree. On five real Item commits: two behaviour changes pass, three fixture rewrites fail, one named `redFirst` test does not exist. | advisory first | an exemption for Items that keep behaviour |
| `attest` | `864d3013` | `@system/attest`: a Verdict as an unsigned in-toto Test Result Statement, byte-stable. | later | nobody reads an unsigned Statement today |
| `otel` | `c76c9f76` | `@system/otel`: a Work record as an OTLP/JSON trace with deterministic IDs, and the `traceparent` of an attempt. Run on one real Work: 11 spans. | library only | nobody reads traces today |
| `command-id` | `899aa9ba` | `Host.command` reuses `Host.once` and keeps the first result in a new table `commands`; `item.new`, `defect.add`, `defect.withdraw`, `artifact.confirm` and `release.approve` go through it. Red through a real Host first: `item.new` twice with one `commandId` gave `i-1` and `i-2`. Each write row says `once` or `idempotent`, and the client resends only those. The agent ran the full `pnpm check`: green. | as is, three Items | a refusal that began nothing is no longer remembered; the table is never pruned; an N-1 Host reading a store with the new table was not run |
| `web-parallel` | `058ac8f4` | A tab that will not close is ended at its own target with CDP `Target.closeTarget` (a hung page on a real local Chrome: the other tab and the browser stay); `answer-links.json` keeps each link as a `url_citation` with its place in the answer; an optional `answerRunningStallMs` ends a generation that shows as running and grows nothing; the conversation URL is in the evidence while the answer is written. | four Items; A and D now | fake site only; whether a stuck tab holds the Site is unknown; the two link files are told apart by order; a chat address in `web-evidence@1`; no value chosen for the stall |

Two things worth saying about the two new packages: both agents built what was asked and then advised against
shipping it now, for the Charter's reason (use before expansion). The branches keep the mapping for the day a
consumer exists.

## The prototypes together

Eighteen of the twenty branches (all but `command-id` and `web-parallel`, which finished later) were merged one by one into a local branch `proto/integration` (not pushed), in the
order proposed below. Eleven merged with no conflict: `attempt-hardening`, `selection-guard`, `mcp-relisten`,
`base-broken`, `client-restart`, `tolerant-read`, `write-set`, `portable-workflows`, `source-capture`,
`account-signals`, `attest`. Seven conflicted with a branch merged before them and were left out:

| Branch | Conflicting files |
|---|---|
| `junit-test-names` | `packages/verifiers/src/check-run.ts` |
| `failure-class` | `packages/work/README.md` |
| `join-manifest` | `packages/work/src/index.ts` |
| `pass-reliability` | `packages/host-protocol/src/operations.ts`, `packages/schedule/src/pass.ts` |
| `reference-check` | `packages/verifiers/README.md`, `packages/verifiers/src/index.ts` |
| `red-first` | `packages/verifiers/src/checks.ts` |
| `otel` | ADR-0025, `packages/README.md`, `scripts/tests/package-layers.test.ts` |

On the merge of the eleven the build passed and `node scripts/unit-affected.ts ae8491fb` gave 2121 pass, 3 fail of
2124. The three failures are worth more than the passes:

- The guard of `selection-guard` failed on `packages/verifiers/src/load-evidence.ts`, the stored kind `base-broken`
  adds: written on one branch, it caught another branch's unselected stored schema on first contact.
- `System's own checks: a change to docs alone runs only docs` fails: `selection-guard` made `tools` run on every
  change and did not update this test. A fault of that branch alone.
- `no shipped Workflow outputs a checkout without repo.write` fails: the fixture of
  `packages/work/tests/roles.test.ts` does not resolve a `{release: <path>}` part. A fault of `portable-workflows`
  alone.

Run alone, `node scripts/unit-affected.ts ae8491fb` on five of the conflicting branches passed with no failure
(`failure-class`, `join-manifest`, `reference-check`, `red-first`, `otel`); `pass-reliability` had one failure, the
guard that every Host operation is driven by a smoke test: its new operation `pass.record` has none.

## Order proposed for Items

Not Items yet: the operator settles the Intent first. The order puts what failed in use before what might.

1. **Stop the leaks** (independent of each other): `attempt-hardening`, `selection-guard`, `mcp-relisten`.
2. **Make failures readable**: `base-broken`, `junit-test-names`, `failure-class` with the two writer fixes.
3. **Survive a restart and a revert**: `client-restart`, `command-id`, then `tolerant-read` (reader release first).
4. **Parallel Items**: `write-set`, then the context cap, then `join-manifest`, and the first real run of 15
   questions measured as [RES-0049](RES-0049-fan-out-and-result-handoff.md) section 5 says.
5. **Other repositories and the night**: `portable-workflows`, `pass-reliability` (lock record first).
6. **Research evidence**: `source-capture` (storing half), `web-parallel`, then `reference-check` after the prompt
   asks for DOIs; `account-signals`.
7. **Advisory or later**: `red-first` as an advisory step; `attest` and `otel` wait for a consumer.

Several branches touch the same files (`packages/work/src/index.ts`, `failures.ts`, `check-plan.ts`,
`.system/checks.yaml`), so they are Items with `after:` between them, not twenty parallel Works: the night's own
lesson about write sets.

## Decisions only the operator can make

1. **Sandbox sockets.** Hide the session bus, gpg-agent and docker sockets from a Worker? It may break tools a
   Worker uses.
2. **A new key in a stored record or public file needs two releases** (reader, then writer). Adopt it as a rule in
   AGENTS.md? `tolerate`, `planMaxItems`, a real `base-broken` kind and a `files` list on conflict failures all wait
   on it.
3. **The 16-entry Task context** and the **8 KiB step instructions**: raise them (a loosened strict schema the
   previous release cannot read), or change what a branch hands on (one bundle per `investigate`)?
4. **Vendor text.** Remove the English for Claude Code and Codex, where a typed probe exists, and make Antigravity a
   sixth exception kept in one data file?
5. **A re-run when the base passes.** One re-run would end many `change:unit` reopens; it also hides a flaky test
   once. AGENTS.md forbids retrying a flaky test until it passes; one recorded re-run is what the base-fails path
   already does.
6. **Refuse or warn** when write sets overlap.
7. **`tools` on every change** (about 57 s more for a docs-only Work), or keep a filter nobody can prove?
8. **A line for the last Pass in `system status`**: its output is a public format.
9. **Red-first for Items that keep behaviour**: a field on the Item, or advisory only.
10. **Which repository** the first research run uses (asked before, still open).

## What was not done

- Only `command-id` ran the full check suite (by its agent's report); no prototype ran the checks of
  `.system/checks.yaml` or the upgrade rehearsal.
- No prototype ran against a real agent CLI, a real website, a real Crossref, a real trace backend or a real
  Claude Code client. Each note lists what it verified against a stand-in only.
- The seven branches that conflict were not reconciled, and the three failures of the merged eleven were not fixed.
- One review agent wrote its report to a mistyped path `/tmp/claude-1013/-home-tan` and removed that directory
  afterwards. No Claude Code project is rooted at `/home/tan`, so the directory was most likely created by the
  mistake itself; it cannot be shown now.
- Research pages that did not load are named as gaps in each of RES-0049 to RES-0053.

## Stored evidence

The reports and notes, as `file@1` Artifacts (read one with `system artifact cat <id>`):

<!-- artifacts:begin -->
| Report | Artifact |
|---|---|
| `review-host-mcp-cli` | `sha256:b0a92aa1600fb3ee2f6b46c70f903a719fb651993485be6ea8281d2e6f258fbf` |
| `review-install-schedule-small` | `sha256:3e41d9e930bf7105ef6039f4df17f6b6738df2305d50e824593409072eb1e0fc` |
| `review-runtime-cli-attempt` | `sha256:ae86001641a1c9f45f2e1d2b176aa3336f745eb4b12a344e1bdaa10777beb4e4` |
| `review-runtime-web` | `sha256:f688126bae69b0b616750fd530a7879ba7722340588db1824fd6b7670612203b` |
| `review-verifiers-effects-git` | `sha256:7685e769c5df8eb47662f6f1ef03d0458681f0989cc7f795dea409921190f049` |
| `review-work` | `sha256:0663a6014be78e0e7e5beb305860b1908fe5a9626621a95edb282cf987770243` |
| `proto-account-signals` | `sha256:abc52e1d322ac3307dff3dbce8322fac6bdf7dfe2a9c6f058e3ce7ca6a48e2c2` |
| `proto-attempt-hardening` | `sha256:38f7770e299278314c1dd67176d9bd59c926e803c8752e4aaf3a1535395743c3` |
| `proto-attest` | `sha256:9a8e8cd2516d5c7a460b0976bc74ef7ff15c017a1a15c663366fc6ed589b4a81` |
| `proto-base-broken` | `sha256:6524cd81ac5dc4f3c8cbc0a05f27be043e3ea929a497e2ed08c449d86f97f0a1` |
| `proto-client-restart` | `sha256:fe787fa5d56687eacd1f4220ef3cf5bd4f2a93ab94089feb6b749e8433a83cc9` |
| `proto-failure-class` | `sha256:8ad1afb651af8d45a1b9f3779147923c682f8735c2614944b310cf10a2af2050` |
| `proto-join-manifest` | `sha256:b493348f64c3fc993ebb51cd1201fcfeb8e7f92619807f789b60c93e57e45083` |
| `proto-junit-test-names` | `sha256:d60309ec1ef2139d40ae12adaa096e4c03906fd1bcb295c4324639e5d9413645` |
| `proto-mcp-relisten` | `sha256:f40fb01fb85746d427aa44ec07efb3104174e01554554ca7e300e1b3779ed8c2` |
| `proto-otel` | `sha256:8bf93f6b317631d8a27e221d326107b0e24a87390c2314db2cd159089741a8a0` |
| `proto-pass-reliability` | `sha256:10dad724e0134f73dc33b9853869fa5466c54cfbd8e9a4e1fa10f89ef76d56a5` |
| `proto-portable-workflows` | `sha256:38f6be02ecaa1d0ba9bf6c96093742751137de07cebeca779b2013b63fa317f0` |
| `proto-red-first` | `sha256:41c8c361a7b12331479888588692be745f16c6e5681b37b8ca639be980b51bc8` |
| `proto-reference-check` | `sha256:88f50a1a3bb6f99ee2927bbb139fd8eb14d4d789f591eb1a9d4890a42f03d027` |
| `proto-selection-guard` | `sha256:c12078dacb6f6748f9b3e63393145fb43f3e5a441940bf61fdfb40de0ec46cf9` |
| `proto-source-capture` | `sha256:5f0397c9d07fe29b1d62ad56c6cda52725ded161f3230417e5c75366a563b8bc` |
| `proto-tolerant-read` | `sha256:ebbdc3df466aff12bc405bed89b09cb12e82d0087de45fb78d2a0d45cfed8691` |
| `proto-write-set` | `sha256:e7c2ab687109f1f1ef4540b8ec92587ba74e6f6d1091e7701821d1ef7a81b725` |
| `proto-command-id` | `sha256:871744c6e5847dc85d53f905a94291db4173c898a9e9c52bfd3f0ef39963b457` |
| `proto-web-parallel` | `sha256:50d003669544d8b6f974fdc8e5b70088396ce8560499262ff9eef0bfa45ea9ec` |
<!-- artifacts:end -->
