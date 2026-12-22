# gate

One command that says whether a pull request into `dev` meets the merge rule, so whether a
[Coordinator](../../GLOSSARY.md) may merge it without asking the operator. It prints the
answer and **merges nothing**: it has no option that does, and it writes nothing to GitHub,
to the refs or objects of the checkout, or to the Host. It is a client of the running Host,
through the operations of [`api`](../api/README.md).

The rule a Coordinator follows is
[in the `orchestration` skill](../../.agents/skills/orchestration/SKILL.md#6-merge). The
command reads the part of it named here, and [what it cannot tell](#what-it-cannot-tell)
stays with the Coordinator.

## Run it

From a checkout of the repository, whose `origin` is it on `github.com`:

```sh
node ~/.system/current/packages/gate/bin/gate.ts <pull request number>
```

It needs a serving Host in `SYSTEM_HOME` (default `~/.system`), the Host that holds the
`review` Works, `git` 2.38 or later, and `gh` on the `PATH`, signed in to an account that
may read the repository.

The first line of standard output is the answer. The second names the pull request and the
head that was read. Each further line is one reason.

| Answer | Exit status | Means | Reasons |
| --- | --- | --- | --- |
| `merge` | 0 | Everything the command reads is there, and it touches nothing that is asked | `met:` what was found |
| `not-yet` | 3 | Evidence is missing | `missing:` each thing, then `ask:` what the operator would be asked afterwards |
| `ask` | 4 | The operator decides | `ask:` why |
| none | 1 | Something could not be read; one line on standard error says what | none |

## What it reads

**From GitHub**, with `gh api`: the pull request, the tip of `dev`, the check runs and
commit statuses of the head, and its review threads. **From git**: it fetches the head and
`dev` from `origin` into a temporary directory and reads the change from the merge base.
**From the Host**: the succeeded `review` Works of the pull request, each with the head it
read, its Worker and its text. A comment on the pull request is not read.

`not-yet` is answered when any of these lacks:

- The pull request is open.
- The check `check` ran on the head and succeeded, and so did every other check that ran
  there and every commit status. A check other than `check` that was skipped did not run.
- The head holds the newest `dev`.
- No review thread is open.
- A `review` Work read the head and its text ends with the fixed line that the
  [Workflow](../work/README.md#review) asks for, naming no important finding. No review of
  the head names one. With more than 200 lines added or deleted outside tests
  (`packages/*/tests/` and `*.test.ts`) and documents (`*.md`), two such reviews by Workers
  of two providers.

A review of an earlier commit counts as one of the head when every later commit is a merge
of `dev` whose tree is exactly what `git merge-tree` gives for its two parents. A merge
that needed a conflict solved or was changed by hand, and any other commit, ends that.

`ask` is answered when the evidence is there and any of these holds:

- The pull request goes into another branch than `dev`.
- A file of CI or the Check, of logins, of permissions, of this rule or of how packages are
  installed changed. The list is `PATHS` in [`rule.ts`](src/rule.ts).
- `pnpm-workspace.yaml` adds or raises a catalog entry or changes anything else, such as an
  `allowBuilds` answer. `pnpm-lock.yaml` holds a package or a content it did not, or moves a
  package's dependency to another version. A workspace package that takes a version already
  in the lock file asks for nothing. A package's `scripts` changed.
- A line of a test was deleted, or an added line of a test skips or isolates one.
- A review of the head names a deleted, skipped, loosened or isolated test, or a kind that
  is always asked, or does not end with the fixed line beside one that does.
- A file is binary, or one of the files above cannot be read.

## What it cannot tell

- What the Host publishes or sends out, stored data that an older release can no longer
  read, and a document that steers people or Workers other than those in `PATHS`. Nor
  whether a release or the installed Host is concerned.
- Logins, permissions or the Check handled in a file that `PATHS` does not name: it relies
  on the reviewer's line for those.
- Whether a review is right. It takes the numbers of the fixed line and reads no other text.
  Independence of the reviewer is the Host's rule.
- Whether an important finding is disputed: only a new head or review closes it here.
- A check that GitHub does not list yet, and who reported a check or status.
- A comment outside a review thread, and whether the pull request is a draft.
- Anything that changes after it answers: it is about the head and the `dev` it read.

## Tests

`tests/gate.test.ts` runs the real entry as a child process in a checkout of a bare git
repository, with a stand-in Host on a real socket and a stand-in `gh` that refuses a write.
No test calls GitHub.
