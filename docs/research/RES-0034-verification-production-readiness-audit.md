---
id: RES-0034
type: research
status: active
date: 2026-12-03
summary: What a pass proves in System today - the enforced guarantees with the tests that pin them, seven probes that show where a pass says less than it seems, the 25 recorded Escaped defects by missing oracle, and upstream mechanisms at pinned commits.
related: [RES-0018, RES-0019, RES-0020, RES-0031, RES-0035, ADR-0003, ADR-0013, ADR-0014, ADR-0019]
---

# Verification audit: what a pass proves today

**A dated code reading, seven probes and a reading of the Host's records.
Not a penetration test, not an approval to build anything, and not a
statement that System is production-ready.** The evaluation protocol and
the proposed first step are in
[RES-0035](RES-0035-verification-evaluation-protocol.md).

Baseline: `dev` at `123741c094c13e131041bb0548161bccc29bac35` (2026-12-03),
Host release `cc305107d58f`. Paths below are of that commit; read the code
again after `dev` moves.

Each finding carries one class, and a class is never upgraded by wording:

| Class | Meaning |
|---|---|
| Fact | The code does it and a named test pins it, or the code says so in one place |
| Demonstrated | A [probe](verification-probes/README.md) or a recorded Escaped defect shows it |
| Risk | It follows from the code; nothing has shown it happen |
| Hypothesis | A belief about cause or benefit, not measured |
| Proposal | Something that could be built; nobody has decided to |
| Operator decision | Only the operator can settle it |

## 1. Three questions, and what answers each today

| Question | What answers it today | Class |
|---|---|---|
| 1. Did the configured verification run correctly, on the right subject? | The controller and the Verifiers (section 2) | Fact: enforced and tested |
| 2. Is the evidence sufficient for what the Task required? | Nothing. A Task's "Done when" is guidance and only a Verifier's criteria gate (PLAN section 0, standing decision of 2026-11-16) | Fact: by decision |
| 3. Does the result satisfy the Intent? | Nothing. An Intent "is not itself checkable" ([GLOSSARY](../../GLOSSARY.md)); `intent@1` holds a title and a Markdown body (`packages/work/src/operator-records.ts`) | Fact: by design |

A `succeeded` Work therefore means question 1 was answered yes for the
criteria its Workflow names. It says nothing about questions 2 and 3, and
no record claims that it does.

## 2. What is enforced

| Guarantee | Where | Test that pins it |
|---|---|---|
| The criteria are pinned at admission from the Task's base commit; a change that edits `.system/checks.yaml` cannot weaken them | `packages/verifiers/src/checks.ts` (`pinChecks`) | `packages/verifiers/tests/verifiers.test.ts`: "a change that breaks a check fails; a Worker editing checks.yaml cannot weaken the pinned criteria" |
| A Verdict about another subject or other criteria, a pass without evidence, or evidence that is not stored, is `error` | `packages/work/src/verification.ts` (`bindVerdict`) | `packages/work/tests/controller.test.ts`: "a verdict about another subject, other criteria, or without stored evidence is an error, never a pass" |
| A changed subject voids the old Verdict | controller | same file: "retry --step after failed checks reruns the Worker and re-verifies the new subject; the old verdict never counts" |
| A Verifier whose version changed since admission does not judge: `error` in a Work, `hold` on the merge | `verification.ts` (`askVerifier`) | `packages/work/tests/verification.test.ts`: "a pin mismatch is an error for the controller and a hold for the merge check; the verifier is not asked" |
| An unknown criteria name refuses admission | `checks.ts`, `citations.ts` | `verifiers.test.ts`: "an unknown criteria name refuses admission, naming the known ones: a typo never means \"every check passes\"" |
| A check both the change and its base fail is `inconclusive`, after one re-run; a pass after a failed run carries `flaky` | `packages/verifiers/src/check-plan.ts` (`decide`) | `verifiers.test.ts`: "still inconclusive after the re-run is held with all four runs as evidence"; "the re-run is bounded to one" |
| A run in which no check was selected is `inconclusive`, not a pass | `checks.ts` (`repo-checks-v2`) | `verifiers.test.ts`: "repo-checks-v2: no check ran because every one is limited by paths the change does not touch is inconclusive; v1 still passes; a touched path still runs its check" |
| A check never runs outside the Sandbox | `packages/verifiers/src/confine.ts` | `packages/verifiers/tests/sandbox.test.ts` |
| Only a clean pass held by a pass Verdict is reused; a failure never is | `packages/verifiers/src/check-reuse.ts` | `verifiers.test.ts`: "a failed verdict is not reused; a pass is, on the release event too" |
| The merge commit is checked again, a release is checked as a change from the running one, and the installed release runs `afterInstall` | `.system/checks.yaml`, ADR-0014, ADR-0019 | `packages/install/tests/upgrade-rehearsal.test.ts` |
| A model may block and never accepts; a Model check runs in shadow until its precision is measured | [ADR-0013](../decisions/ADR-0013-models-decide-what-to-try.md) decisions 1 and 4 | a decision, not code: no Model check exists |
| Both use cases run through one controller and a real Host | Workflows | `packages/testing/smoke/verify.test.ts` |

These guarantees are the part of the product that is production-oriented
already. Nothing below asks to weaken or replace one of them.

## 3. Where a pass says less than it seems

The probes are in [verification-probes](verification-probes/README.md):
seven fixtures run through the real Verifiers of the baseline. Each asserts
a `pass`, and all seven passed on 2026-12-03 (Node 24.22.3).

### V-01 The pin covers the list of checks, not what a check executes

**Demonstrated (DEV-P4), by design.** A check's command is pinned; the
script it calls and the tests that script runs are the change's own. In
the probe a change breaks the code and replaces the body of the script
the pinned command calls: the Verdict is `pass`, and the list of changed
tests is empty because the script is not a test file (`isTestPath`,
`packages/work/src/changed-tests.ts`).

In this repository the pinned `unit` check is `node scripts/unit-affected.ts`,
and `scripts/test-sets.ts` decides which files the test sets hold. Neither
is a Gate path (`gates:` lists `.system/checks.yaml`, `.github/workflows/**`
and the layer table) and neither is listed as a changed test. What stands
in the way today: the `tools` check runs the tests of `scripts/**`, the pull
request shows the diff, and the operator releases. **Risk:** no recorded
Escaped defect is of this kind.

### V-02 A weakened or deleted test is disclosed, not judged

**Demonstrated (DEV-P5), by design.** The file comment of
`changed-tests.ts` says the list "never holds, fails or blocks a Work". In
the probe a change breaks the code and turns the one assertion into
`assert.ok(add)`: `pass`, with the test file listed as `modified`. The
disclosure is computed from git, so a Worker cannot leave a file out; what
the change did to the assertion is not examined. **Risk:** no recorded
Escaped defect is of this kind.

### V-03 Satisfied rests on tests the implementing Worker names

**Demonstrated (DEV-P6), by design.** `satisfied-tests-v1` runs the setup
checks and exactly the named tests on the Task's base
(`packages/verifiers/src/satisfied-tests.ts`); it reads the Task only for
its base. In the probe the Task states two obligations and the named test
covers one: `pass`. The repository's own checks do not run (`verifiers.test.ts`:
"satisfied-tests-v1: the named tests pass on the base; the repository's own
checks (here a failing unit) do not run"), and the Item then counts as done
(`packages/work/src/status.ts`; `verify.test.ts`: "... ends the Work
Satisfied; the named tests ran on the base, and `system status` counts the
Item done"). Of the 479 succeeded `develop` Works in the records, 3 ended
Satisfied (Items rsn-1, ns-4 and gate-3).

### V-04 Selection and reuse trust each check's `paths`

**Demonstrated (DEV-P7) and recorded once.** The reuse key holds the files
a check's `paths` select ([verifiers README](../../packages/verifiers/README.md),
"Reuse"), so a check that reads a file outside its `paths` is not selected
when that file changes, and an earlier pass is reused. In the probe the
check's command fails at the second commit and the Verdict is
`pass (reused ...)`. The selection half escaped once: Escaped defect
`f6f0ca59` (iso-2), where the `web` check held the test that shows the
defect and the change touched none of its paths. The README states the
limit for `reads:`; whether each check of `.system/checks.yaml` reads only
what its `paths` name has not been measured. **Risk** for every check but
that one.

### V-05 The oracle existed and ran on a later event

**Demonstrated by records** (class B of section 4). `9084723c` (st-1) was
caught by an `afterInstall` check at the release, and `5aefb21f` by
`upgrade`, which then ran on `release` only. Both were answered with a
deterministic change: the upgrade rehearsal now runs on `merge_group`
(Items rb-1 and inst-4).

### V-06 A citation pass says the quotations are at their URLs

**Demonstrated, and a documented limit** ("Claims are not checked against
quotes", verifiers README). `citations-v3` reads `claims` only to see that
each source has one, and reads the report only for its `[id]` marks
(`packages/verifiers/src/citations.ts`):

- **SCI-P1:** the quotation is on the page; the claim says the opposite
  (a randomised trial that proved causation, where the page says an
  observational cohort and that causality cannot be inferred), with another
  sample size and effect, and the report adds an uncited paragraph: `pass`,
  "all 1 quote(s) found at their URLs".
- **SCI-P2:** one confirmed source and five URLs that answer 404: `pass`,
  "1 of 1 readable confirmed". Unreadable sources are not counted (pinned
  by "v2: a 403 source is unreadable, not wrong: with one confirmed
  readable source it passes"), so the share of sources that exist at all is
  not part of the Verdict.
- **SCI-P3:** one confirmed source and one readable page that does not hold
  its quotation: `pass` at the pinned `minConfirmedRatio` 0.5.

In the records the shapes of SCI-P2 and SCI-P3 are rare: of the 218
succeeded research Works, 198 had every source readable and confirmed, 18
had a readable source whose quotation was not found, 5 had a source that
could not be read, and none had half its sources unreadable (969 sources
confirmed, 45 not confirmed, 9 unreadable).

The reason and the `citation-check@1` evidence name every unconfirmed and
unreadable source, so nothing is hidden; the Verdict is still `pass`. The
page is fetched at verification time and only its hash and a passage of at
most 300 characters are kept, so a later reader cannot check the quotation
against what was fetched.

### V-07 Nothing in a Research Workflow runs or reproduces an analysis

**Fact.** `research.yaml` and `research-source.yaml` have three steps:
investigate, citations, accept. Their outputs are `report` and `sources`.
No Artifact kind holds a dataset, a method, parameters or an environment,
and no Verifier re-runs a calculation. Numerical and statistical
correctness, provenance and reproducibility are outside what System
verifies; a model cannot establish them either. The
[stable release gate](../requirements/stability.md) therefore carries an
analysis as a `develop` Work in a repository whose required checks re-run
it, and adds no Workflow.

### V-08 Why the model review replay missed both targets

[RES-0019](RES-0019-model-review-replay.md) found 0 of 2. From the defect
records:

- **st-1** (`9084723c`): a line printed at column 0 broke an awk rule of
  the `afterInstall` check `workers`. The rule is in `.system/checks.yaml`,
  outside the diff, and ran only at the install. **Fact.**
- **ag-2** (`a65b8b7b`): the adapter did not pass the inputs directory to
  the real `agy`, which then denies the read in headless mode. The tests
  used a fake agent. **Fact.**
- The replay's Worker read the base commit and the diff. It could not run
  the change, the install check or the real tool. **Fact** (RES-0019,
  Method).
- One run per case and two cases: the result is not a rate. **Fact.**
- Two answer keys of [evalset-1](RES-0020-review-eval-set.md) did not
  match the Host's records: the st-1 key named a "line-length rule" (the
  record: a column-0 rule), and the finish-1 key described the problem Item
  finish-1 was to solve, not the defect recorded against it (`e6d78213`: a
  field the real `agy` fills differently). **Fact.** The three keys were
  rewritten from the records on 2026-12-03.

**Hypothesis:** reading a diff finds defects whose cause is in the diff,
and misses defects whose oracle is an environment or a later check. The
records agree as far as they go: the same replay found `03e6fe2f`
(redact-1, a multi-line case the tests lacked) on a diff thought clean,
and a model's security review found `7654c8f2` (iso-2: the Item says the
retry uses the operator socket; the code does not). Two cases support
nothing stronger than "worth measuring on class D" (section 4).

## 4. The recorded Escaped defects, by the oracle that was missing

`defect_list` on 2026-12-03 holds 26 records, one withdrawn. Each of the
25 is labelled by the oracle that was missing; a borderline record takes
the class of the cheapest oracle that would have caught it. The operator
accepted the scheme on 2026-12-03 (Intent `4068279a5e6d`).

The labels were read twice. A second reader, a model given the records,
the six definitions and the rule above and not the first labels, labelled
all 25 on 2026-12-03 at the operator's request. It agreed on 24. On
`65eea499` it chose F where the first reading had A, and F stands: the
cause is not reproduced, no check ran against a stand-in for it, and a
token race that takes hours is not a cheap check against the real tool.
The operator delegated this review and has not read the labels in person;
the Intent cites 11 for class A, the count before the second reading.

| Class | Meaning | Count |
|---|---|---|
| A | The checks ran against a fake, a fixture or the operator's machine; the real tool or machine differs | 10 |
| B | An oracle existed and did not run on the Work's event or paths, or was not in the checks | 5 |
| C | A racy test, or an incomplete fix of one | 3 |
| D | An Obligation was stated and no test covered it | 3 |
| E | The check that ran was too loose | 1 |
| F | A design defect seen at real use; no Obligation stated it | 3 |

Each quotation is copied from the record's `reason` (or `foundBy`, where
marked) and was checked against the stored Artifact.

| Record | Item or commit | Class | Quoted from the record |
|---|---|---|---|
| `01d80c6a` | rb-2 | A | "a test's `git init --bare` inherited GIT_DIR" |
| `d635a324` | d7b896af | A | "The Item's tests run under the project's own Python (3.12), so no check saw it" |
| `a65b8b7b` | ag-2 | A | "agy auto-denies read_file of in/context/context-1.json in headless mode" |
| `e6d78213` | finish-1 | A | "agy 1.5.18 with --json-schema in stream-json puts the schema-shaped JSON in the last agent_response step's text" |
| `ff31a01e` | 3ce107c | A | "The check must ask the installed `system`, not the checkout's" |
| `1d446b89` | agyhome-1 | A | "agy refuses them (permission check failed for read_file / write_file)" |
| `8887780b` | iso-3 | A | "The Work's checks passed on the operator's machine, where bubblewrap starts" |
| `d4761009` | iso-6 | A | "a test that passes only where bubblewrap starts" |
| `6afb5c2a` | iso-3 | A | "The launcher's tests use a fake `system` on PATH, so the real Node choice was never exercised" |
| `bf4f9e1c` | pass-5 | A | "Its test fed repo.write as a granted capability, a shape no real Account has" |
| `5580e51b` | 3ce107c | B | "System's checks did not run the bootstrap smoke" |
| `359d33a7` | cls-1 | B | "release PR #354 CI (docs impact DOC-IMP-001)" (`foundBy`) |
| `9084723c` | st-1 | B | "found by the release check's upgrade rehearsal" |
| `f6f0ca59` | iso-2 | B | "runs only for changes under packages/web-worker, packages/web-driver, that test file and test-support/headed.ts, and iso-2 changed none of them" |
| `5aefb21f` | 3ed40b30 | B | "the Works' checks did not run `upgrade` (it runs only on `release`)" |
| `0d3df10f` | flaky-1 | C | "the first fix (74001ed) only waited for an unannounced account" |
| `fd9fd8ca` | f2316c3 | C | "the second flaky-1 fix left the web login race" |
| `2e894220` | smoke-fast-1 | C | "the test is racy, not the update" |
| `47e5f6f6` | ss-6 | D | "develop.yaml and hygiene.yaml never set retry.rerunUnchanged (sc-9)" |
| `03e6fe2f` | redact-1 | D | "the multi-line `pem` pattern (BEGIN ... END) only ever sees one line" |
| `7654c8f2` | iso-2 | D | "iso-2's Item says the verify-again retry uses the operator socket (ADR-0016 decision 4). It does not." |
| `1c2314b2` | fc8e0de7 | E | "The afterInstall workers check only looks for a capabilities line" |
| `107b0560` | sc-7 | F | "The Worker redid the change and lost part of it" |
| `65eea499` | ag-2 | F | "two agy processes refreshing one OAuth token can invalidate each other" |
| `9add9a19` | gate-1 | F | "approval can loop" |

Where the second reader named a second choice with less than high
confidence, the record is borderline: `359d33a7` (B, or D), `47e5f6f6`
(D, or C), `107b0560` (F, or D), `01d80c6a` (A, or F), `a65b8b7b` (A, or
D), `ff31a01e` (A, or F), `03e6fe2f` (D, or E), `1d446b89` (A, or F),
`65eea499` (F, or A) and `1c2314b2` (E, or D). Moving all of them to their
second choice gives A 7, D 5, B 4, C 4, F 4 and E 1: A stays the largest.

What the table says, if the labels hold:

- The suspected bottleneck, an Obligation no test covered (class D), is 3
  of 25.
- The largest class (A, 10 of 25) is not a gap in mapping requirements to
  evidence. The evidence was real and was about a stand-in. The rule that
  answers it exists ([AGENTS.md](../../AGENTS.md), "Fast, testable
  feedback": a new command has a smoke test through a real Host) and is
  about what the checks run against.
- Class B (5 of 25) was answered each time by moving a check to an earlier
  event, which is deterministic and already done for the cases recorded.
- No record is of the kinds V-01, V-02 or V-03.

So the hypothesis "the limiting factor is deciding whether an objective is
complete" is **not supported as stated** by the records: most escapes
passed checks that did not meet the real environment. It is not refuted
either: an unmet requirement nobody noticed leaves no record.

## 5. Upstream mechanisms, at pinned commits

Read from source and tests on 2026-12-03, not from READMEs; nothing was
executed. No dependency is recommended: each row is a mechanism to
understand.

| Project (commit, licence) | Mechanism, where | System today | Smallest lesson |
|---|---|---|---|
| [Harbor](https://github.com/harbor-framework/harbor) (`fc5ab8eb8466`, Apache-2.0) | One table maps each failure type to retry, grade and "has a valid reward" (`src/harbor/models/trial/error_policy.py`); a trial's reward is valid only when every recorded exception allows it (`models/trial/result.py`, `reward_valid`); the tests are uploaded at verify time and may run in a separate environment | `inconclusive` and `error` Verdicts, `failure.kind` (`load`, `check`); 510 failures of the range have class `unknown` | Report run validity apart from pass and fail, from one closed table |
| [Gas City](https://github.com/gastownhall/gascity) (`8d7d6ac6b756`, MIT) | `[steps.check]`: the controller runs a script and its exit code decides; exit 75 is "the infrastructure gave no verdict" and spends no attempt, exit 78 holds the step (`docs/reference/specs/formula-spec-v2.md`). `tally` was removed from the SDK | The base re-run infers load; a check cannot say so itself | A check may declare "I could not judge"; only worth it if the `load` class recurs (6 in the range) |
| [Paperclip](https://github.com/paperclipai/paperclip) (`fc09515c7e0f`, MIT) | A required quality review is met only by a human's decision bound to the exact document revision or attachment hash and to a hash of the requirement; otherwise it is stale (`server/src/services/required-quality-review.ts`). Review rounds are capped at 3 by default, then a human (`issue-execution-policy.ts`). By default an agent's own claim completes a task (`native-runtime/completion-contracts.ts`) | `confirmation@1` binds an operator's confirmation to one Artifact; Approvals bind to a commit | System already has the binding; a human scientific judgement is a `confirmation@1`, not a Verdict |
| [Zeroshot](https://github.com/the-open-engine/zeroshot) (`d9eed2c6fd19`, MIT) | A caller-owned executable gets the exact head revision and answers one of accepted, pending, repair, refused; malformed output stops delivery (`docs/concepts/delivery-validation.md`). Inside the graph two model reviewers can accept; the loop ends in a failure after its bound (`zeroshot/src/native_v2_templates.rs`) | VerifierPort; ADR-0013 forbids a model's accept | Keep the acceptance outside the model; a bounded loop that ends in a failure, never in an accept |
| [Inspect AI](https://github.com/UKGovernmentBEIS/inspect_ai) (`0e1bb9a65683`, MIT) | Three outcomes per sample: scored, errored, unscored, with the unscored left out of the denominator and counted; model-graded scorers ship with no calibration tooling (an agreement metric only). Scanners are the separate Inspect Scout package | None for an evaluation of Verifiers | Score an eval set with three denominators; build the labelled set yourself |
| [gh-aw](https://github.com/github/gh-aw) (`2278dac4165e`, MIT) | The agent job is read-only; a separate job with scoped permissions applies schema-checked outputs within `max` and `target` limits | EffectPort, Gates, Approvals | Nothing new for verification |
| [StrykerJS](https://github.com/stryker-mutator/stryker-js) (`8f24ef0be3a2`, Apache-2.0) | Mutation testing; a tap runner drives `node --test`; TypeScript needs a loader; no diff option, only `mutate` line ranges; incremental mode does not see changes outside mutated and test files | `changedTests` disclosure | A way to measure V-02 on the tests a change touched; a cost with no recorded defect behind it yet |
| [DVC](https://github.com/iterative/dvc) (`b59add99ee66`, Apache-2.0), [Snakemake](https://github.com/snakemake/snakemake) (`bef497acaded`, MIT) | A lock of command, dependency hashes, parameters and outputs per stage; a stage is stale when one differs. Snakemake reruns on five triggers (mtime, params, input, software environment, code). Both record lineage and detect staleness; neither checks that a rerun gives the same bytes | Check reuse keys a pass by the same kind of hash | For an analysis Workflow, if the operator wants one: a manifest of inputs, command, parameters and environment as Artifacts |
| [Hypothesis](https://github.com/HypothesisWorks/hypothesis) (`b1841830afc2`, MPL-2.0) | Property tests with shrinking and a replayable failure; Python only | No property-testing library in the lockfile | None now |
| [Beads](https://github.com/gastownhall/beads) (`c9d5848a9f84`, MIT) | `acceptance_criteria` is free text, never evaluated on close | "Done when" in an Item line | Structured text is still not a Verdict |
| [OpenHands benchmarks](https://github.com/OpenHands/benchmarks) (`07f0e162072b`, MIT) | Builds per-instance images and collects patches; the grading is the external SWE-bench harness and its hidden tests | None | The expected outcome stays hidden from the agent |

Ranked by use to System now: Harbor's validity table and Inspect's three
denominators (for the eval set of RES-0035), then Gas City's "could not
judge" exit and Paperclip's exact-revision human decision (both close to
what System has), then the rest. Not verified: the Atlas activity figures
beyond a sample of 16, Inspect Scout's licence, OpenHands' sandbox code.

## 6. Not examined

- A crash between a check's end and the recorded Verdict, beyond the tests
  of `packages/testing/smoke/publish-crash.test.ts`.
- A Worker that writes `satisfied` and also changes files.
- Whether each check of `.system/checks.yaml` reads only its `paths`.
- DNS rebinding in the citation fetch (named as not covered in the README).
- Any Work's transcript: the records were read through `defect_list`,
  `work_report` and `system work list` only.
