---
summary: What a listed part is, which lines of tests are read, and where a new file goes
covers: [packages/gate/src/rule.ts]
related: ["[[packages/gate/docs/reviews]]", "[[packages/gate/docs/conditions]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# Listed files

Part of [gate](../README.md). The lists are `FILES` and `PARTS` in `src/rule.ts`. A path that begins with the name of a package is in `packages/`.

A **part** is a section of a document with those under it, a declaration of a source, or a key of a `package.json`. It counts when its text changes, or when it is added, removed or renamed. The comment above a declaration is not compared.

## Place a new file

- **A script** is asked about. It may join `SCRIPTS` in `src/rule.ts`, which need two reviews and no question, only while no workflow, `package.json`, other script or source names it, and no test file with a rule of its own imports it.
- **A file in `src/` or `bin/` of `packages/runtime/`** is listed for logins, permissions or both, or has its reason here. `tests/gate.test.ts` is red until then.
- **An operation** in `api/src/index.ts` is not listed, so look yourself: another device may ask one marked `read: true`, but for `account.list`.

### Files of the runtime that are not listed

- `packages/runtime/src/prompt.ts`: it asks a Worker and holds it to nothing.
- `packages/runtime/src/vendor-text.ts`: it reads a CLI's message, and holds no login or sandbox setting.

## Skipped and isolated tests

Read are the new lines of a file under `packages/*/tests/` or named `*.test.ts`:

- One that begins with `skip`, `only` or `todo` of `test`, `it`, `describe`, `suite`, `t` or `context`, as in `test.skip(`, is asked about.
- Any other that names one of the three as a property or an option, or declares a name that a `skip:` of the file holds, needs a review of the head, by what [`review.yml`](../../work/workflows/review.yml) says.
