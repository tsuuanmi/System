---
summary: What a checkout needs, how to run its Check, and how to carry one Work from it
---
# Work on System itself

To try a change, the Host runs from the checkout. The one that carries your Works has [an install](install.md).

## Prerequisites

Linux, and:

| Need | Version and use |
| --- | --- |
| Node.js | 24.22.3 or a later 24 release, with Corepack |
| bubblewrap | 0.4.0 or later. `bwrap --dev-bind / / --unshare-pid --proc /proc true` must exit 0, or no Host starts |
| Git | At least 2.31 for the Host ([one exception](../../packages/runtime/docs/what-a-capture-takes.md)), 2.38 for the [merge gate](../../packages/gate/README.md), 2.41 for this Check |
| Python | 3.8 or later, for the documentation checks |
| A Worker's CLI | Signed in, to run a Work |
| `gh` | Signed in, for a workspace with `pullRequest` |
| `pdftotext` | Optional, for [citations of a PDF](../../packages/verification/docs/citations.md) |

## Steps

```sh
nvm install && nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm check
SYSTEM_HOME=$(mktemp -d) pnpm host check
```

`pnpm check` is the Check. The last command boots a Host on a home of its own and prints `"ready": true` ([or not](when-something-fails.md#from-a-checkout)).

## Run a Work

1. **Approve a workspace.** Run `mkdir -p -m 700 ~/.system` and write `cordis.patch.yml` in it with [the row of a Project](add-a-project.md#2-add-the-row) for this repository, whose Check is `corepack pnpm install --frozen-lockfile && node --run check`. Leave `pullRequest` out until an Account offers [`review.finding`](give-an-account-work.md#reviews).

2. **Serve.** `pnpm host serve` serves once it prints `{"listening":`, until Ctrl-C.

3. **[Write the Task](write-a-task.md)** and submit it. Nothing asks for a confirmation:

   ```sh
   pnpm --silent system work submit --repository /home/me/workspaces/System --task task.yml
   pnpm --silent system work show --work <work id>
   ```

`work show` gives the state, the Check and the [report](../../packages/work/docs/run-an-attempt.md#the-report). A passed Check is not your approval. **Keep the Work ID:** the same request on the same commit returns the same Work, also a failed one; a new `--key` repeats it.

The result is a [branch](../../packages/work/docs/how-a-work-moves.md#branch-names) in the repository. With `pullRequest` the Host also pushes it and opens a draft pull request; `system work publish --work <id>` repeats a failed try. It never merges: [the way to `dev`](work-and-clients.md#from-a-work-to-dev).
