---
name: verify
description: Use before claiming work is done, passing, fixed, merged, released, deployed or reproduced, before a commit, push or pull request, before reporting a number or finding, and before trusting a subagent's or worker's report. Each claim needs fresh evidence from this turn on the exact subject; one about somebody else's work may rest on what a program recorded for that subject.
---

# Verification before a claim

A claim is made only from **evidence**: something you produced in this turn, on the exact subject the claim is about, that would have come out differently if the claim were false. A run from before your last edit, an agent's summary, a configuration file or the fact that you changed the code is not evidence.

**Somebody else's work** is the exception. A claim about it may rest on evidence that a program recorded for the exact subject, such as the Host's Check on a commit or a CI run of it, and, for a test that can fail, on its row in the writer's table of cases ([test](../test/SKILL.md)), read against the test. Open that evidence; run again only a claim that none of it covers.

## The gate

For each claim you are about to make (in a message, a commit, a pull request, a report, a ticket):

1. Name the claim and its exact subject: a working tree, a commit SHA, a build, a deployed version, a dataset version, a result file.
2. Find its evidence: the project's evidence map in `.agents/project.md` first, then the table below.
3. Run it now, in full, on that subject. For somebody else's work, open what is recorded, and run only what that does not cover.
4. Read the exit code and the machine-readable result (JSON, a status field, a hash, a count of failures), not a summary line's wording.
5. State the claim with its evidence, or state what the evidence actually shows.

## Claim → evidence

| Claim | Evidence | Not evidence |
|---|---|---|
| A test is right | Yours: you saw it red for the predicted reason, then green ([test](../test/SKILL.md)). Somebody else's: its row in the writer's table of cases, read against the test | It passes once |
| A bug is fixed | The reproducing test or command: red with the fix reverted, green with it restored | The code changed |
| Tests pass | The affected tests, then the project's suite, exit 0 on the current tree after a fresh build. A Worker inside a Work runs the affected tests, and the Host runs the rest | One file green; a build from before the last edit |
| Builds, types, lint | Each command exits 0 with the project's pinned toolchain | One of them standing in for another |
| Docs agree | The project's docs checks exit 0; each changed behaviour is described where its doc lives | The docs were edited |
| CI passes | The CI run of the exact commit SHA you mean, status success | A run of an earlier commit; local runs |
| Merged | After a fetch: `git merge-base --is-ancestor <commit> origin/<branch>` exits 0 | A local branch; a page that looks merged |
| Deployed, live | The running service reports the version or commit you mean, and its health check passes | The deploy command returned |
| An agent's work is done | Its diff (`git diff --stat` and the changes), each changed test with a reason, and for each of its claims what a program recorded for that exact subject, or the row of a test in its table of cases; the evidence above where neither covers it | "Done", "all tests pass" in its report |
| A number in a report | The command or notebook that produced it, rerun on the pinned data (hash or version) and seed, gives the same value within the stated tolerance | A number copied from an earlier run or a log |
| A result is reproduced | A fresh run from a clean environment (pinned versions, data hash, seed) gives the same outputs | It ran on your machine before |
| A source says X | You read the passage in the source (quote it with the locator: page, section, line, commit) | A search snippet; a model's summary of it |
| An automation works | A dry run, then a real run on a safe target, its outputs checked; a second run changes nothing more | The script exits 0 once |
| Requirements met | Each requirement of the task, line by line, against the evidence above | Tests pass |

## The report

- Each claim with the command, run ID or source behind it, and its result.
- Every failure the evidence shows, by name, including one you did not cause.
- **Not verified**: each check you did not run or could not run, and why. A claim without evidence goes here, not above.

Words that predict instead of report ("should pass", "probably", "looks fixed", "seems to work") mark a claim still missing its evidence: run the evidence, or move the claim to Not verified.
