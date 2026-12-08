# Agent skills

What an agent working on this repository (a session of the operator, a subagent, a System Worker) uses besides [AGENTS.md](../AGENTS.md).

## The skills come from plugins; this folder holds what is ours

- The generic skills live in the [craft](https://github.com/tsuuanmi/craft) plugin, one copy for every repository: `test` (test-first; its `standard.md` is the standard for a test) and `verify` (evidence before a claim). `/craft:setup` writes a repository's profile. Install once per machine:

  ```sh
  claude plugin marketplace add tsuuanmi/craft
  claude plugin install craft@tsuuanmi
  ```

- [`project.md`](project.md) is System's profile, which those skills read first: its commands, where its tests live, its evidence map and links to its rules.
- `skills/` holds only what belongs to this repository: [dsh-doc](skills/dsh-doc/SKILL.md), facts about DSH and a change to a package's plugin shape (AGENTS.md "Read before changing" 5), copied from DSH and kept byte for byte by a test; [site-map](skills/site-map/SKILL.md), a Site's UI map; [item-line](skills/item-line/SKILL.md), how a caller writes an Item line ([ADR-0029](../docs/decisions/ADR-0029-an-item-line-rests-on-checked-anchors.md)), which `system install` and `system update` link into the user's skills so every repository's sessions read the installed release's copy.
- A rule stays in its own home (`AGENTS.md`, a README); `project.md` links it. Where a skill, `project.md` and `AGENTS.md` disagree, `AGENTS.md` wins and the others are fixed.
- A System Worker follows its Workflow's instructions first (`packages/workflows/develop.yaml` makes it work test-first); the skills agree with them.

## Which skill when

| Situation | Skill |
|---|---|
| Code that changes behaviour or fixes a bug | `craft:test` |
| About to claim done, passing, merged, released; trusting a Worker's report | `craft:verify` |
| Something is broken, failing or slow | `mattpocock-skills:diagnosing-bugs` (a loop that goes red), then `craft:test` |
| Review a branch against the repository's standards and its spec | `mattpocock-skills:code-review` |
| A question to answer from primary sources | `mattpocock-skills:research` |
| Stress-test a plan before writing Items | `mattpocock-skills:grilling` |
| Writing or rewriting an Item line, a Task, a context pack | `item-line` |
| Terms, `GLOSSARY.md`, an ADR | `mattpocock-skills:domain-modeling` |
| A module's interface, a seam, testability | `mattpocock-skills:codebase-design` |
| Steps only a person can do | `mattpocock-skills:wizard` |
| Writing a skill, `AGENTS.md` or `CLAUDE.md` | `mattpocock-skills:writing-for-agents` |

`craft:test` covers `mattpocock-skills:tdd` (vertical slices, seams, faking only at the boundary, tautological tests), so the operator's user settings block it with the permission rule `Skill(mattpocock-skills:tdd)` in `permissions.deny`.

## Proposed for craft

Generic, one word each, with what differs per repository in its profile:

| Skill | For | What it adds |
|---|---|---|
| `brief` | all | A unit of work an agent finishes in one attempt: goal, files, tests, invariants, out of scope, done when; one independent part per unit. System's context pack and Item line, for any tracker. |
| `reproduce` | research | Pins data (hash), code (commit), environment and seeds; every number and figure in a report traces to the command that made it; a rerun from clean gives the same output. |
| `experiment` | research | Hypothesis, prediction and analysis plan written before the run; controls, sample size and stopping rule fixed in advance; deviations reported. |
| `literature` | research | Primary papers read and quoted with a locator; what a source shows kept apart from what it claims. |
| `automate` | automation | A job that is idempotent, has a dry run, judges a stall by "no progress for N" and not a total time, reads machine-readable output, and never retries a step whose side effect is unknown. |
| `release` | software | Cut, check and roll out a release with evidence at each step and a rollback path. |
