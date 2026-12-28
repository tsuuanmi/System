---
summary: What a checkout of System needs, how to run its Check, and how to boot a Host from it and carry one Work
related: ["[[docs/operations/setup]]", "[[docs/operations/add-a-project]]", "[[docs/architecture/component-boundaries]]", "[[docs/research/RES-0010-dsh-0-3-stack-qualification]]"]
---
# Work on System itself

Once for each machine that builds System. The Host here runs from the checkout, to try a change; the one that carries your Works has [an install of its own](install.md). The skills for a coding agent: [`.agents/README.md`](../../.agents/README.md).

## Prerequisites

| Need | Version | Note |
| --- | --- | --- |
| Linux | | The supported platform. [What has run on a Mac](add-a-machine.md#what-has-been-tried) |
| Node.js | 24.22.3 or a later 24 release | The floor DSH declares; `.nvmrc` names the line. Outside the install an older Node only warns: a Host was seen to boot on Node 22, which DSH does not support |
| Corepack | The one shipped with Node | Gives the pnpm version named in `package.json` |
| bubblewrap | 0.4.0 or later, with unprivileged user namespaces | A Host does not start without the [process namespace](../../packages/runtime/README.md#the-process-namespace) it makes. `bwrap --dev-bind / / --unshare-pid --proc /proc true` must exit 0 |
| Git | 2.31 or later for the Host | See [below](#which-git) |
| Python | 3.8 or later | For the [documentation checks](../governance/documentation.md#check-a-change), which the Check runs |
| Claude Code | A signed-in `claude` on `PATH` | Only to run a Work; the Check uses a stand-in |
| GitHub CLI | A signed-in `gh` on `PATH` | Only for a workspace with [`pullRequest`](add-a-project.md#2-add-the-row) |
| Codex | `codex` on `PATH` | Only for a [Codex Account](add-an-account.md#a-codex-account) |
| muse-cli | 0.3.35 or later | Only for a [Muse Account](add-a-muse-account.md) |
| `pdftotext` | Of Poppler (Ubuntu: `poppler-utils`); tried with 0.86.1 | Optional: without it the [citation check](../../packages/verification/README.md#citation-workers) opens no PDF |

### Which git

| For | Git |
| --- | --- |
| The Host | 2.31, except over [a sparse checkout with files missing](../../packages/runtime/README.md#what-a-capture-takes) |
| The [merge gate](../../packages/gate/README.md) | 2.38, for `git merge-tree --write-tree` |
| The Check of this repository, on any machine | 2.41, for [the tests of `packages/git`](../../packages/git/README.md#tests) |
| Another machine that runs Checks | [The major and minor version of the Host's git](../../packages/verification/README.md#set-up-a-machine): raise both together |

With an older git the first `system update` works, and a second one to the release that `current` names refuses that good release: it "is not what the commit holds". One to another release that is there installs it anew.

## Steps

From the repository root:

```sh
nvm install && nvm use            # or select Node 24 your own way
corepack enable                   # puts the pinned pnpm on PATH
pnpm install --frozen-lockfile    # no dependency install script runs
pnpm check                        # the Check: documentation check, typecheck, then the tests
SYSTEM_HOME=$(mktemp -d) pnpm host check    # boot the Host's Profile on a home of its own and print its readiness
```

`pnpm check` exits 0 after some minutes ([measured](recovery-and-releases.md#move-the-host-to-another-machine): 130 s on 8 threads, 210 s on 4), with `fail 0` and a last line that begins with `tests: every test:`.

`pnpm host check` exits 0 and prints `"ready": true` with one entry for each [row of the Host](../../packages/host/README.md#rows):

```json
{ "id": "work", "name": "@system/work", "state": "mounted" }
```

The row `sandbox` is `disabled`, by the [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase). For anything else, see [When something fails](when-something-fails.md#from-a-checkout).

## Run a Work

1. **Approve a workspace.** Make the Host home where it is not there yet, `mkdir -p -m 700 ~/.system`, and in it `cordis.patch.yml`. For one workspace the whole file is:

   ```yaml
   - id: work
     config:
       workspaces:
         - path: /home/me/workspaces/System
           check:
             name: check
             run: corepack pnpm install --frozen-lockfile && node --run check
             timeoutSeconds: 600
   ```

   [Add a Project](add-a-project.md) says what you approve and what each field means. Try the file with `pnpm host check`, then [run the Check once by hand](prove-a-check.md). Leave `pullRequest` out at first: it needs an Account that offers [`review.finding`](give-an-account-work.md#reviews), and this file has none.

2. **Serve.** `pnpm host serve` serves once it prints a line that begins `{"listening":`, until SIGTERM or SIGINT. A second Host of one home exits 3.

3. **Write the Task**, `task.yml`:

   ```yaml
   title: Add the parser
   goal: Add the parser with a test.
   context: Read the package README first.
   constraints:
     - Keep the public entry point.
   acceptance:
     - id: parser-works
       requirement: The parser handles the documented input and its test passes.
   ```

   `title`, `goal` and `acceptance` are required, `context` and `constraints` are not. The command line reads an object as YAML from a file, or from standard input with `-`; MCP takes the object.

4. **Submit it**, here or from a [Coordinator](connect-a-coordinator.md):

   ```sh
   pnpm --silent system work submit --repository /home/me/workspaces/System --task task.yml
   pnpm --silent system work show --work <work id>
   claude mcp add system -- node /home/me/workspaces/System/packages/mcp/bin/mcp.ts
   ```

   Neither way asks for a confirmation.

**When it worked**, `work show`, from any session, gives the state, the Check and a [report for each criterion](../../packages/work/README.md#the-task-and-criterion-report): `met`, `unmet`, `blocked`, or `check` where the Check decides. One `unmet` or `blocked` stops the step before a candidate or a Check. `acceptance` stays `unverified`: a passed Check is not your approval.

- **Submit once and keep the Work ID.** The same request on the same commit returns the same Work, also a failed one: to repeat it, give a new `--key`.
- **The result** is a [branch in the repository](../../packages/work/README.md#branch-names) at the candidate: the Task's `branch` with its Work suffix, or `system/<work id>`.
- **With `pullRequest`** the Host also pushes the branch and opens a draft pull request. `work show` has the tries and the live state, and `system work publish --work <id>` repeats a failed one. The Host never merges. Next: [review and repairs](work-and-clients.md#from-a-work-to-dev).

To try a change on a home that is thrown away, follow [Rehearse a release on a machine](recovery-and-releases.md#rehearse-a-release-on-a-machine).
