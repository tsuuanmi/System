---
summary: Which files, parts and lines of tests are asked about or need reviews, and where a new file goes
covers: [packages/gate/src/rule.ts]
related: ["[[packages/gate/docs/reviews]]", "[[packages/gate/docs/conditions]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# Listed files

Part of [gate](../README.md). The lists are `FILES` and `PARTS` in `src/rule.ts`. A path that begins with the name of a package is in `packages/`.

A **part** is a section of a document with those under it, a declaration of a source, or a key of a `package.json`. It counts when its text changes, or when it is added, removed or renamed. The comment above a declaration is not compared.

## Asked

| Holds | Whole files | Parts |
| --- | --- | --- |
| CI, or what `pnpm check` runs | `.github/`, `scripts/` but the two [below](#two-reviews), the root `package.json`, `tsconfig.json`, `biome.json`, `.nvmrc` | `.agents/project.md`: Commands |
| How packages are installed | `.npmrc`, `.pnpmfile.{cjs,mjs,js}`, in any directory | |
| The merge rule | `CLAUDE.md`; `src/`, `bin/`, `docs/`, `package.json` and `README.md` of `gate` and `merge`; `reports/src/github.ts`; `api/src/evidence.ts`; `work/workflows/review.yml` | `.agents/project.md`: Rules. `orchestration` skill: steps 5 and 6. `release` skill: steps 1 to 4. `AGENTS.md`: Work in the workspace, Boundaries. `docs/architecture/work-and-pull-request.md`: Review and merge, Who acts. `docs/operations/work-and-clients.md`: Record an operator's answer, Prove the result, From a Work to `dev`, Ask for a review. `mcp/skills/system/SKILL.md`: Prove the result, When to ask the operator |
| What keeps a reviewer independent | | `work/src/{index,record}.ts`: what finds who wrote a change and bars their logins from its review |
| Who may merge through [`ui`](../../ui/docs/merge-command.md), and what guards the [port and the address](../../ui/docs/who-can-reach-it.md) of its page | `ui/src/{approve,peer}.ts`, `ui/bin/{approve,guard}.ts` | `ui/src/beside.ts`: the guard. `exports` of `ui` |

## Two reviews

| Holds | Whole files | Parts |
| --- | --- | --- |
| A script that only a test runs, as the thing it tests | `scripts/analysis-check.py`, `scripts/reopen-remote-control.sh` | |
| The code that runs or contains the Check | `git/src/`; `verification/package.json`, `verification/bin/check-machine.ts`, `verification/src/{checks,contain,protocol,remote,scratch}.ts`; `work/workflows/development.yml`, `work/bin/macos-namespace.ts`, `work/src/{elsewhere,macos,processes,ssh,workflows}.ts` | `exports` of `git` and `work`. `work/src/index.ts`: what runs the Check, and what a reviewer is given to read. `work/src/record.ts`: the Check a Work pins, and what a failed one blocks |
| Logins or credentials | `runtime/bin/worker-machine.ts`, `runtime/src/{antigravity,claude-code,codex,index,machine-protocol,remote}.ts`; `website/bin/website-machine.ts`, `website/src/{remote,row,secrets,transport}.ts`, `website/src/providers/*/{http,index}.ts`; `work/src/{accounts,publish}.ts`; `host/src/{backup,home,release,scratch,settings}.ts`; `mcp/bin/{gateway,http}.ts`, `mcp/src/{gateway,http,row}.ts` | `exports` of `runtime`, `website` and `mcp`. `host/bin/host.ts`: what closes the Host home. `website/src/providers/gemini/protocol.ts`: where the cookie is sent. `work/src/index.ts`: what keeps login values out of texts for Workers and for publication |
| Permissions | `.claude/`; `install.sh`; `host/cordis.yml`, `host/src/{machines,scratch,settings,todo-edit,unit}.ts`; the files of `runtime` and `mcp` in the row before but `machine-protocol.ts`; `mcp/bin/mcp.ts`; `api/src/socket.ts` | `docs/architecture/development-phase.md`: What is on and off, The full set of Checks. `exports` of `api`, `host`, `mcp` and `runtime`. `api/src/index.ts`, `host/bin/host.ts`, `host/src/todo.ts`, `mcp/src/index.ts`: what another device may ask. `work/src/index.ts`: `admit`, which refuses an unapproved workspace. `host/src/status.ts`, `work/src/report.ts`: what takes emails and login names out of `status` |

## One review

What judges Research or Engineering, or a skill: `verification/src/`, `work/workflows/`, `schedule/bin/`, `mcp/skills/`, `.agents/skills/`, and every case, a file `cases/<id>.yml` in any directory.

## Place a new file

- **A script** is asked about. It may join the two above only while no workflow, `package.json`, other script or source names it, and no test file with a rule of its own imports it.
- **A file in `src/` or `bin/` of `packages/runtime/`** is listed for logins, permissions or both, or has its reason here. `tests/gate.test.ts` is red until then.
- **An operation** in `api/src/index.ts` is not listed, so look yourself: another device may ask one marked `read: true`, but for `account.list`.

### Files of the runtime that are not listed

- `packages/runtime/src/prompt.ts`: it asks a Worker and holds it to nothing.
- `packages/runtime/src/vendor-text.ts`: it reads a CLI's message, and holds no login or sandbox setting.

## Skipped and isolated tests

Read are the new lines of a file under `packages/*/tests/` or named `*.test.ts`:

- One that begins with `skip`, `only` or `todo` of `test`, `it`, `describe`, `suite`, `t` or `context`, as in `test.skip(`, is asked about.
- Any other that names one of the three as a property or an option, or declares a name that a `skip:` of the file holds, needs a review of the head, by what [`review.yml`](../../work/workflows/review.yml) says.
