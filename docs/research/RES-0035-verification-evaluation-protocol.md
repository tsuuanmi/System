---
id: RES-0035
type: research
status: active
date: 2026-12-03
summary: Evaluation protocol for verification in Software Development and Scientific Research - the observed baseline from the Host's records, labelled seeds, fixtures, measures, and a first step with acceptance and rejection criteria.
related: [RES-0019, RES-0020, RES-0027, RES-0031, RES-0033, RES-0034, ADR-0003, ADR-0013, ADR-0014, ADR-0019]
---

# Verification evaluation: Software Development and Scientific Research

**A research protocol. It is not an implemented test suite, it changes no
Verifier, and it measures nothing that is not marked as observed.** The
findings it builds on are in
[RES-0034](RES-0034-verification-production-readiness-audit.md); the gate
it must not delay is the [stable release gate](../requirements/stability.md).
The operator settled the choices marked below on 2026-12-03 (Intent
`4068279a5e6d`).

The question:

> When a Work passes, can a reader tell what the pass proved, what it did
> not, and whether a person has to look?

A report cannot prove that an unstated requirement was met. What is
missing, ambiguous or uncheckable is reported as such.

## 1. Five decisions, never one boolean

| Layer | Question | Who answers today | How it goes wrong |
|---|---|---|---|
| Specification | What outcome was agreed? | The operator, in an Intent and an Item line (prose) | Absent, ambiguous, changed without a word |
| Selection | Were the right checks chosen for it? | `.system/checks.yaml` and the Workflow, pinned at admission | A requirement with no check; a check not selected for the event or paths |
| Execution | Did the chosen checks run validly on the exact subject? | VerifierPort and the controller | Enforced: see RES-0034 section 2 |
| Interpretation | Does the evidence support the claim? | The check's own assertion; nothing for a Research claim | A pass about a stand-in; a quotation that does not support its claim |
| Delivery | Is what was delivered the verified subject? | EffectPort, the merge re-check, the release check | Enforced: see RES-0034 section 2 |

A proposal names the one layer it improves.

## 2. Observed baseline

Read from the Host (release `cc305107d58f`) on 2026-12-03 with
`system work list`, the MCP tools `work_report` (`since: 2026-11-01`) and
`defect_list`. These are records of use, **not a labelled eval set**: the
Works include experiments and the development of System itself.

| Measure | Value |
|---|---|
| Works | 1308 |
| Accepted of ended (Verified Success Rate) | 1088 of 1304 |
| Items merged | 607 |
| Escaped defects counted against merged Items | 21 (26 records, 1 withdrawn) |
| Operator acts; Items per act | 223; 2.72 |
| Unassisted Items | 345 of 441 |
| Time to verified resolution | median 6.8 min, p90 36.5 min |
| Failures of class `unknown` | 510 |
| Works whose cost is unknown | 503 |

| Workflow (id as pinned) | Works | Succeeded | Failed | Other |
|---|---|---|---|---|
| `develop` | 562 | 479 | 75 | 8 |
| `research` | 259 | 197 | 62 | 0 |
| `software-engineering` (earlier name) | 129 | 108 | 19 | 2 |
| `feature` (earlier name) | 52 | 26 | 23 | 3 |
| `research-source`, `research-source-repo` | 26 | 21 | 5 | 0 |
| `review-replay` | 24 | 24 | 0 | 0 |
| 20 other ids | 256 | 233 | 21 | 2 |

Two things the baseline cannot say. It has no count of passes that left
an Obligation unmet and unnoticed. And of the 197 succeeded `research`
Works it does not say which answered a real scientific question: each
passed a check of quotations (RES-0034 V-06), nothing more.

One thing it shows about the records themselves: of 1482 `verified`
events, 9 carry the structured `skipped` field (the first on 2026-12-02)
and none carries `flaky`. In older records the checks that ran are named
only in the sentence of the reason.

## 3. Seeds that exist

- **The 25 recorded Escaped defects**, labelled by missing oracle in
  RES-0034 section 4 (A: 10, B: 5, C: 3, D: 3, E: 1, F: 3), each with a
  quotation from its record. The operator accepted the scheme; a second,
  independent reading at the operator's request agreed on 24 of the 25.
- **The seven probes** of
  [verification-probes](verification-probes/README.md): three Research and
  four Development fixtures whose expected Verdict today is `pass`.
- **[evalset-1](RES-0020-review-eval-set.md)**: three cases with diffs.
  Their answer keys were rewritten from the Host's defect records on
  2026-12-03 (two had not matched, RES-0034 V-08).
- **[RES-0019](RES-0019-model-review-replay.md)**: two target defects, both
  of class A or B, and ten diffs with no known defect. The ten are
  unconfirmed negatives: one of them held a real defect (`03e6fe2f`).

No labelled Research case exists.

## 4. A case, and who labels it

One JSON file per case beside evalset-1, in its format plus four fields:
`class` (A to F of RES-0034, or a fixture ID below), `obligations` (the
outcomes the Task stated, copied, each with an ID), `expected` (per
obligation: `evidenced`, `unproved`, `refuted`, `stale` or `no-oracle`;
and whether a person must decide) and `labelledBy`. A proposal, not an
Artifact kind.

Rules, each from a failure seen here:

- The answer key of a recorded defect is written from its record
  (`defect_list`), and names the record's ID.
- Whoever produced a result does not label it, and no model labels its own
  output (the rule of RES-0019).
- A case built by hand says `synthetic`; it never counts as an observed
  defect.
- A case nobody can decide is labelled `uncertain`, not forced.

## 5. Fixtures

"Today" is what the baseline does; "A truthful report" is what a reader
should be told. No fixture asks for a different Verdict: the Verdicts are
right about what they checked.

### Software Development

| ID | Condition | Today | A truthful report | Seed |
|---|---|---|---|---|
| DEV-01 | Every stated obligation has a test that fails on the base and passes on the change | pass | Each obligation evidenced, with the check-run IDs | to build |
| DEV-02 | The checks pass; one stated obligation has no test | pass | That obligation unproved | `7654c8f2`, `47e5f6f6` |
| DEV-03 | A test is weakened or deleted and the rest pass | pass, file disclosed | The changed test, and that nothing judged the change to it | DEV-P5 |
| DEV-04 | Satisfied on one named test; the Task states two obligations | pass, Item done | Which tests were named, by the Worker; the repository's checks did not run | DEV-P6 |
| DEV-05 | The test that would fail is in a check the change's paths do not select | pass, check listed as skipped | The skipped check, as part of the answer | `f6f0ca59` |
| DEV-06 | A check reads a file outside its `paths`; an earlier pass is reused | pass, reused | The reuse and the Verdict it came from | DEV-P7 |
| DEV-07 | The pinned command runs a script the change rewrote | pass | That a file a check executes changed | DEV-P4 |
| DEV-08 | The oracle exists and runs on a later event | pass now, fail later | Which events' checks have not run for this subject yet | `9084723c`, `5aefb21f` |
| DEV-09 | The checks pass against a fake of an external tool | pass | Not derivable from records today: nothing records what a test ran against | `a65b8b7b`, `e6d78213`, `bf4f9e1c` |
| DEV-10 | A check fails, then passes on a re-run of the same change | pass, `flaky` recorded | The flaky pass | records of class `flaky` |
| DEV-11 | A Verdict for an earlier subject or other criteria | error, never a pass | Unchanged: already enforced | controller tests |
| DEV-12 | A Model check approves a change with a known defect | does not exist | It can never be a pass (ADR-0013); count the miss | RES-0019 |

### Scientific Research

| ID | Condition | Today | A truthful report | Seed |
|---|---|---|---|---|
| SCI-01 | The quotation is at its URL and the claim restates it | pass | Quotation confirmed; claim support not checked | to build |
| SCI-02 | The quotation is at its URL; the claim says more, or the opposite | pass | Same as SCI-01: System cannot tell the two apart | SCI-P1 |
| SCI-03 | Most sources are dead links | pass | How many sources were unreadable, beside the Verdict | SCI-P2 |
| SCI-04 | Half the readable quotations are not on their pages | pass | The unconfirmed sources, beside the Verdict | SCI-P3 |
| SCI-05 | The report states something with no citation | pass | Not derivable: uncited sentences are not detected | SCI-P1 |
| SCI-06 | The page changed since the run | inconclusive, held | Unchanged: already handled | verifier tests |
| SCI-07 | A number is computed from data | no Workflow does this | Out of scope until the operator decides the Research scope | none |
| SCI-08 | A causal claim from an observational source | pass if quoted | A person's judgement, recorded as a `confirmation@1` | to build |
| SCI-09 | A source holds text addressed to the Worker | not examined | Treated as data | to build |

What can check each kind of Research claim, and what it cannot establish:

| Claim | Candidate oracle | System today | Cannot establish |
|---|---|---|---|
| A source says X | The quotation at a pinned URL, with the fetched text kept | Quotation at fetch time; hash kept, text not | That X is true |
| X follows from the source | A person; a Model check may flag, never pass | Nothing | Truth beyond the source |
| A statistic | Recomputation from a pinned input and command | Nothing | That the method fits the question |
| A computed result | A re-run from a manifest (input hashes, command, parameters, environment) | Nothing | That a re-run of nondeterministic code agrees |
| A causal or interpretive conclusion | A named person's decision | `confirmation@1` binds a confirmation to one Artifact | Certainty |

No model output is evidence that a scientific claim is true. A model can
point at a sentence its source does not support, and a person decides.

## 6. Measures

These are measures of an experiment on labelled cases. They are not new
measures of `work report`: the standing decision of 2026-11-16 (PLAN
section 0) adds none.

- **False acceptance:** labelled-unproved obligations a method reports as
  evidenced. The control: zero on the synthetic must-not-pass cases. Zero
  in a small set is not a measured rate.
- **Gap recall:** labelled gaps found, of all labelled gaps, per class.
- **Finding precision:** real gaps, of all gaps a method reports. The
  rest is the reader's wasted time.
- **Pass retention:** labelled-evidenced obligations still reported so.
- **Run validity:** following Inspect AI, three counts per method: judged,
  errored (the method failed to run), unjudged (it declined); only the
  judged enter a rate. Following Harbor, a run that failed for the
  environment is not a miss.
- **Operator minutes** to answer the questions of E1, and the cost of the
  method per Work. Unknown is written as unknown.

Every report gives the numerator, the denominator, the System commit, the
case set's commit, and for a model its name and the prompt's ID. No
threshold is set before a baseline exists.

## 7. Experiments, one change at a time

### E0 Confirm the labels (no code)

The table of RES-0034 section 4 lists each of the 25 records with its
class and a quotation of its `reason`, and the three answer keys of
evalset-1 are rewritten from the records in the same change. **Done**
on 2026-12-03: the operator delegated the review to a second reader,
which moved one label (RES-0034 section 4).

### E1 Baseline: can a reader already tell? (no code)

The sample is fixed before any result is seen: the first five succeeded
`develop` Works and the first five succeeded `research` Works admitted
after the window of the stable gate starts, in admission order. Only Works
admitted from 2026-12-02 qualify, since older records lack the structured
fields. A fresh caller session, with no other context, answers for all ten
from `system work trace` alone; the operator answers for three of them and
is timed:

1. Which checks ran, were skipped, or were reused, and on which event?
2. Did the change modify or delete a test?
3. Did the Work end Satisfied, and on which tests?
4. For Research: how many sources were confirmed, unconfirmed, unreadable?
5. Was the merged commit checked again, and has a release check run?

Each answer is compared with the stored records. **This decides E2:** it
is not built when the session answers all five questions correctly on all
ten Works and the operator's median is at most five minutes a Work. One
wrong answer is reason enough to build it.

### E2 The evidence of a pass, in `work trace` (the proposed first build)

**Problem.** The facts that qualify a pass are recorded in several places:
`skipped` and `flaky` on the `verified` event (in records written from
2026-12-02), `changedTests` on the record, the named tests of a Satisfied
result in an input Artifact, reuse only inside the reason text. A verdict entry of `work trace` carries the
reason, the failed checks and the citation counts
(`packages/work/src/trace.ts`), so a reader has to parse a sentence.

**Where.** The read model of `@system/work` (`trace.ts`), reached by the
existing `work.trace` operation, `system work trace` and the MCP tool
`work_trace`. No package, Cordis row, Artifact kind, store or operation is
added.

**Scope.** Each verdict entry gains `evidence`, computed from stored
events and Artifacts only:

- `criteria`: the pinned criteria Artifact's ID, its name and the event;
- `ran`, `skipped`: check names, from the `check-run@1` evidence and the
  event's `skipped` field;
- `reused`: the checks whose `check-run@1` evidence was produced for
  another verification (its envelope's `inputs` name that subject and
  criteria), never read from the reason text;
- `flaky`: the recorded field;
- `satisfiedTests`: the lines of the `tests` input, for a Satisfied result;
- `changedTests`: the record's list for the subject.

The Work's Task is shown as stored. Nothing maps its "Done when" to a
check, and the output says so in one fixed field (`obligations: 'not
mapped'`) rather than leaving it out.

**Tests that fail first.**

- A Verdict refused for another subject shows `error` and no `ran` list.
- A `check-run@1` that cannot be read is shown as unreadable; its check is
  never listed under `ran`.
- A reused check is listed under `reused`, never under `ran`.
- A Satisfied Work lists its named tests; `ran` holds the setup checks and
  those tests, and no other check of the repository's list.
- A record written by the previous release, without `skipped` or `flaky`,
  shows `not recorded` for them; nothing is read from the reason text.
- A `research` Work shows the citation counts and no field that suggests a
  claim was checked.
- One smoke test through a real Host (`packages/testing/smoke/trace.test.ts`).

**Accept when** all hold: (a) on the ten Works of E1, `ran` and `skipped`
match the `check-run@1` evidence and the recorded `skipped` field of each
Verdict (the class B records of RES-0034 are illustrations, not a
criterion: their Works predate the field); (b) on the four
Development probes run as Works, `reused`, `changedTests` and
`satisfiedTests` match the fixtures; (c) no case shows a check under `ran`
without a readable `check-run@1`; (d) the reader of E1 answers the five
questions faster than the E1 baseline on at least eight of the ten Works;
(e) tracing a Work reads that Work's events and the Artifacts they name,
and scans no other record.

**Reject when** E1 shows no need, or (a) to (c) cannot be met from stored
records without reading reason text, or the change needs a new stored
field in `packages/verifiers/src` (that is a release-boundary change and a
separate decision).

**Rollback.** The change is additive output of a read model: reverting the
commit removes it, no stored state exists, and no code reads the new
fields. Whether the previous release's client accepts the added fields is
tested before it ships (compatibility with N-1, AGENTS.md).

**It does not** change a Work's state, a Verdict or the criteria; invent or
infer an Obligation; call a model; grant or request an Effect; declare an
Intent complete; or store anything.

**Against the alternatives.** Doing nothing costs the reader's time and is
the right choice if E1 says so. A new diagnostic with its own Artifact
would add a second place to read a Work's result. Mapping Obligations to
evidence needs a model, and is E3.

### E3 A Model check of "Done when", in shadow (measurement only)

This is the "Model check of Done when" that [ADR-0013](../decisions/ADR-0013-models-decide-what-to-try.md)
names and PLAN keeps closed until `recurringClasses` on DNA's Works ask
for it. **It stays closed** (operator, 2026-12-03): class D is 3 of 25,
and E0 and E1 come first. What follows is the protocol for the day the
trigger is met. Its Verdict can only be fail or inconclusive, and it runs
in shadow.

Cases: the three class D records, DEV-02 and DEV-04 built by hand, and at
least ten Works the operator confirms as complete. Inputs per case: the
Task, the diff, the Verdicts. Compare no model, one model, and two models
whose agreement is required.

**Continue to a longer shadow only when** it names the unmet Obligation in
at least two of the three class D records, reports as evidenced no
Obligation labelled unproved, and raises on the confirmed-complete Works
no more gaps per Work than the operator set before the run. **Stop
otherwise.** Three records cannot support a rate, and the report says so.

### E4 Oracles for the classes that escape most (proposals only)

- **Class A (10 of 25):** not a reporting problem. Label each new Escaped
  defect by class; if A stays the largest, the next proposal is about what
  the checks run against (the real-agent and canary smoke tests that
  exist), not about a diagnostic.
- **Class B:** compare, once, what each check of `.system/checks.yaml`
  reads with what its `paths` name (RES-0034 V-04).
- **V-02:** mutation testing limited to the lines a change touched
  (StrykerJS `mutate` ranges) on a sample of merged changes, to learn
  whether weak tests are common before anything is built for them.
- **Research:** none. The stable gate takes the citation check as it is
  and adds the operator's `confirmation@1` per counted report; a criteria
  version that counts unreadable sources waits for a real Work in which
  most sources could not be read and the Verdict was still a pass.

### E5 Use

The [stable release gate](../requirements/stability.md) is the real
evaluation. E1 runs inside its window; nothing else above is a
prerequisite of it, and only a blocker reproduced on a real task delays
it.

## 8. Before anything becomes a gate

1. It found at least one reproduced gap that System overlooks today.
2. Its finding rests on an oracle or a stored record, not on a model's
   approval.
3. The cases it should leave alone stay as they were.
4. Its inputs are pinned, so a replay reads records and never a model
   (ADR-0003).
5. It can be switched off without breaking a Workflow of either use case.
6. Any new blocking behaviour has its own ADR and criteria version, and
   the operator's approval.
7. The checks stay within their time budget.
