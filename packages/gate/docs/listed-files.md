---
summary: Which files, parts of files and lines of tests are asked about, or need one review or two, and where a new file goes
covers: [packages/gate/src/rule.ts]
related: ["[[packages/gate/docs/reviews]]", "[[packages/gate/docs/conditions]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# Listed files

Part of [gate](../README.md). Code: `src/rule.ts`. `FILES` holds the files that count whole, `PARTS` the parts of others, by name. A path here that begins with the name of a package, such as `work/src/index.ts`, is in `packages/`.

A **part** is a section of a document, named by its heading and with the sections under it; a declaration of a source, named by what it declares; or a key of a `package.json`. Its text before and after the change is compared, so a change elsewhere in the file gives no reason. A part that only one side has, because it was removed, renamed or added, counts. The comment above a declaration is not compared, and code behind or between comments counts with the declaration before it.

## Asked

| Holds | Whole files | Parts |
| --- | --- | --- |
| CI, or what `pnpm check` runs | `.github/`, `scripts/` but the two scripts [below](#two-reviews), the root `package.json`, `tsconfig.json`, `.nvmrc` | `.agents/project.md`: Commands |
| How packages are installed | `.npmrc` and `.pnpmfile.cjs`, `.mjs` or `.js`, in any directory | |
| The merge rule | `CLAUDE.md`; of `gate` and `merge` the `src/`, `bin/`, `docs/`, `package.json` and `README.md`; `reports/src/github.ts`; `api/src/evidence.ts`, which reads the end of a review; `work/workflows/review.yml` | `.agents/project.md`: Rules. `.agents/skills/orchestration/SKILL.md`: steps 5 and 6. `.agents/skills/release/SKILL.md`: steps 1 to 4. `AGENTS.md`: Work in the workspace, Boundaries. `docs/decisions/ADR-0010-task-and-pull-request.md`: Review and merge, Who acts. `docs/operations/work-and-clients.md`: Record an operator's answer, Prove the result, From a Work to `dev`, Ask for a review. `mcp/skills/system/SKILL.md`: Prove the result, When to ask the operator |
| What keeps a reviewer independent | | `work/src/index.ts`: what finds who wrote a change, gives a review to another login and records the logins barred from it. `work/src/record.ts`: what declares those logins and reads them back |
| The [command of `ui`](../../ui/README.md#merge-what-the-operator-approved), and who may press the merge button of the dashboard | In `ui/`: `src/approve.ts`, `src/approve-button.ts`, `src/peer.ts`, `bin/approve.ts`, `bin/guard.ts` | In `ui/`: of `src/server.ts` and `src/row.ts` who is allowed and what turns it on, of `src/beside.ts` the guard, and `exports` of `package.json`, which chooses the code that `merge` merges with |

## Two reviews

| Holds | Whole files | Parts |
| --- | --- | --- |
| A script that neither CI nor `pnpm check` runs, but a test that runs it as the thing it tests | `scripts/analysis-check.py`, `scripts/reopen-remote-control.sh` | |
| The code that runs or contains the Check | `git/src/`; `verification/package.json`, `bin/check-machine.ts` and, in `src/`, `checks.ts`, `contain.ts`, `protocol.ts`, `remote.ts`, `scratch.ts`; `work/workflows/development.yml`, `bin/macos-namespace.ts` and, in `src/`, `processes.ts`, `elsewhere.ts`, `ssh.ts`, `macos.ts`, `workflows.ts` | `exports` of `git` and `work`. `work/src/index.ts`: what runs the Check, and what gives a reviewer the evidence and the commit it reads. `work/src/record.ts`: the Check a Work pins, and what a failed one blocks |
| Logins or credentials | `runtime/bin/worker-machine.ts` and, in `src/`, `antigravity.ts`, `claude-code.ts`, `codex.ts`, `index.ts`, `remote.ts`, `machine-protocol.ts`; `website/bin/website-machine.ts` and, in `src/`, `remote.ts`, `row.ts`, `secrets.ts`, `transport.ts` and each provider's `http.ts` and `index.ts`; `work/src/accounts.ts`, `work/src/publish.ts`; in `host/src/`, `backup.ts`, `home.ts`, `release.ts`, `scratch.ts`, `settings.ts`; in `mcp/`, `src/row.ts` and `http.ts` and `gateway.ts` of `src/` and `bin/`, which judge the token of a device | `exports` of `runtime`, `website` and `mcp`. `host/bin/host.ts`: what closes the Host home. `website/src/providers/gemini/protocol.ts`: where the cookie is sent. `work/src/index.ts`: what makes the guard of `publish.ts`, passes it on and cleans the texts it gives |
| Permissions | `.claude/`; `install.sh`, which holds the commands an administrator runs with root rights; `host/cordis.yml` and, in `host/src/`, `unit.ts`, `scratch.ts`, `machines.ts`, `settings.ts`, `todo-edit.ts`; the files of `runtime/` in the row before but `machine-protocol.ts`; `api/src/socket.ts`; the files of `mcp/` in the row before, and `bin/mcp.ts` | `docs/decisions/ADR-0009-development-phase.md`: Decision. `exports` of `api`, `host`, `mcp` and `runtime`. What another device may ask, in `api/src/index.ts`, `host/bin/host.ts`, `host/src/todo.ts` and `mcp/src/index.ts`. `work/src/index.ts`: `admit`, which refuses a repository that is no approved workspace. What takes emails and the names of logins out of `status`, in `host/src/status.ts` and `work/src/report.ts` |

## One review

What judges Research or Engineering, or a skill: `verification/src/`, `work/workflows/`, `schedule/bin/`, which the case of this repository runs, `mcp/skills/`, `.agents/skills/`, and every case, a file `cases/<id>.yml` at the root or below any directory. What a table above lists too leads to that as well.

## Place a new file

- **A script.** `tests/workflow.test.ts` goes red when a workflow, a `package.json`, another script or a source names one of the two scripts that lead to two reviews. `scripts/tests.ts` is not such a script: a test file that also holds the table of layers imports it, so its code runs beside another rule of the Check.
- **A file in `src/` or `bin/` of `packages/runtime/`.** List it for logins, permissions or both, or give the reason here. `tests/gate.test.ts` is red until it is.

### Files of the runtime that are not listed

- `packages/runtime/src/prompt.ts`: it asks a Worker and holds it to nothing.
- `packages/runtime/src/vendor-text.ts`: it tells from a CLI's message what failed, and holds no login and no setting of a sandbox.

### Other parts that are not listed

These are near a login or a permission. The reviewer's line covers them, and for a change of at most 20 lines without a review the Coordinator's own reading.

- `api/src/index.ts`: `operations`, which nearly every change of the contract touches. An operation marked `read: true` there is one that another device may ask, but for `account.list`.
- `work/src/index.ts`: `loginDigest`, which only compares; `attemptPublication`, which runs what it is given and records how it ended; and `configSchema`, because the operator's settings name the approved workspaces.

## Skipped and isolated tests

Of a file under `packages/*/tests/` or named `*.test.ts` the lines are read that the file did not have:

- One that begins, after its spaces, with a call of a test function that skips or isolates is asked about: `skip`, `only` or `todo` of `test`, `it`, `describe`, `suite`, `t` or `context`, as in `test.skip(`.
- Every other one that names a skip needs a review of the head: `.skip`, `['skip']`, `{ skip }`, `skip: ...`, the same with `only` and `todo`, and the declaration of a name that a `skip:` of the file holds. The command does not tell code from a string there, nor a test from another value. [`review.yml`](../../work/workflows/review.yml) says which of them the reviewer counts.
