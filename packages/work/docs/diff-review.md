---
summary: Let Workers without a checkout, such as a website, read the diff of a pull request, and what never leaves the machine
covers: [packages/work/workflows/diff-review.yml, packages/work/src/diff-text.ts]
related: ["[[packages/work/docs/review]]", "[[packages/work/docs/lanes]]", "[[packages/website/README]]"]
---
# Read a diff without a checkout

Part of [work](../README.md). Code: `src/diff-text.ts`, `diffFor` in `src/index.ts`. The Workflow `diff-review` gives the change of a pull request as one text to Workers that have no checkout. **It is no review**: the [gate](../../gate/README.md) does not count it, and the state of the head in the comment is made without it. Its findings inform whoever merges. The Host starts none itself; a Coordinator [submits it](../../../docs/operations/work-and-clients.md#ask-for-a-review) with `title` and `reviews`, the ID of the Work.

Its pool `readings` has [one lane](lanes.md) for each provider of a regular Account that offers `review.diff`, which none does by default. It goes on with one reading when the others fail, and names the missing lanes. It has no `result`: each reading is the `output` of its Attempt.

## When it is refused

Admission is that of a [review](review.md#admission), with the same Accounts barred. It is also refused when:

- the git host does not say that the repository is public, or does not answer. This is asked once, at admission;
- something secret stands in the title, a Task, the name of a changed file or the diff, also of a file that would not be shown. The reason names the file or the Work, never the value;
- no part of the diff fits as text, or the names of the changed files alone do not fit;
- the diff, or the changed files read whole, are larger than 8 MiB;
- the title holds an absolute path.

What a release without this Workflow does with such a Work is in [what closes the way back](../../../docs/operations/setup.md#what-closes-the-way-back).

## What counts as secret

- A [login value](publish.md#what-refuses-it) of 20 characters or more, also over several lines.
- What has the form of a token, a private key, or a URL with a user and a password.
- An assignment: a name with a word such as password, secret, token or API key, then `=` or `:`, then a value of 8 characters or more. A value inside a call is not found, and one without quotes only when it has a letter and a digit or stands on a line `NAME=value`.

In doubt the reading is refused, so a made-up value in a test refuses it too. Login values, private keys and forms over several lines are looked for in each changed file as a whole, before and after the change: a key far from the change refuses it too. The exact forms are `FORMS` in `src/diff-text.ts`.

## What a reader is given

The instructions, the Task of the reading, and one Artifact, `reviews.diff` in `work show`, the same for every lane: the Tasks of the Work and of each repair on the pull request, then the diff from the merge base to the head. No Memory, report, Verdict or Worker is in it.

- In the Tasks, lines of the Memory and absolute paths are [replaced](pull-request-text.md#paths-and-the-memory). In the diff only paths under the repository, the Host home, the home and the temporary directory are, so the code stays readable.
- What git writes behind the second `@@` of a hunk is left out: it is cut, so a value in it could not be found.
- A prompt stays within the 64,511 bytes that the [Muse row](../../website/README.md#muse) can send. The Tasks take at most a third, and say where they are cut.
- Code comes first, with the widest context that fits, from the whole function down to 3 lines, then tests, then documents. Without room the smallest files are shown.
- The first line says whether a part is missing, and one sentence names each changed file that is not shown, also a binary one.
