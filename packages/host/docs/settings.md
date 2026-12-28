---
summary: How the operator changes a row, which edits apply while the Host serves, and what `settings.reason` says
covers: [packages/host/src/settings.ts]
related: ["[[packages/host/docs/rows]]", "[[packages/host/docs/account-marks]]", "[[docs/operations/setup]]"]
---
# Settings

Part of [host](../README.md). Code: `src/settings.ts`. Your settings go in `cordis.patch.yml` in the Host home: a list of patches over the [Profile](rows.md), in DSH's patch format.

```yaml
- id: work                # change a row of the Profile
  config:
    workspaces:
      - path: /home/me/workspaces/System
        check: { name: check, run: 'corepack pnpm install --frozen-lockfile && node --run check' }
- id: claude-code
  config:
    model: sonnet
- insert:                 # add rows
    - id: example
      name: '@example/plugin'
```

**The `config` of a patch replaces the whole config of the row.** It is not merged with that of the Profile. A file that is there and cannot be applied stops the boot. The launcher never writes it.

## What applies when

The Host reads the file every half second and applies an edit once two reads in a row are alike.

| Edit | Applies |
| --- | --- |
| Config of `schedule` | Live. The state file of a removed Schedule stays |
| Config of a Worker row: `claude-code`, `codex`, the websites | Live, every field. A running Attempt goes on |
| Config of `ui` or `mcp` | Live: its processes are ended and started again. What a `submit` entry of `mcp` allows is read at each request |
| Config of `machines` | At the [next request](other-machines.md) of a machine |
| `disabled` on `machines` or `mcp` itself, set or taken out | At the next request, and for `mcp` [at once](../../mcp/docs/serve-devices.md), although `pendingRestart` names the row |
| Config of any other row, such as `work` (Slots, Checks, workspaces) | At the next restart |
| A row added or removed, its plugin, any other `disabled` on it or on a group around it | At the next restart |

`settings.pendingRestart` of `host.status` names the rows that wait for a restart. A row whose `id` is missing or no text is told in `settings.reason` instead.

Before the `schedule` row is replaced, the Schedules stop and their pending admissions end. The Workers of a row are [replaced in one step](../../work/docs/run-an-attempt.md#edit-the-accounts-while-the-host-runs).

## When an edit is refused

A row that refuses its edit goes on with the config it has, and the other rows of the file still apply. `settings.reason` names each refused row and the fault until the file is fixed, and each patch that reaches no row.

- **Checked at once**, also when it waits for a restart: the config of `schedule`, `machines`, `ui`, `mcp`, `work` and the Worker rows, because the restart would fail on it. While a Worker row waits, an Account that two Worker rows list is told too.
- **Checked only at the restart**: the config of every other row.
- **Not checked**: a row that is disabled, itself or by a group around it.
- The check of `claude-code` and `codex` makes the login directory of each listed Account, also when you take the edit back.
- The check uses the services that run now. A row that needs one which only the restart brings, such as `credentials` enabled in the same edit, can be refused although the restart takes it.
- A credential name that `.credentials.yaml` does not hold is no refusal: the Account is listed, and is [`signed-out`](account-marks.md) once it is asked. A token stored while the Host serves is used by the next Attempt.

A file that cannot be read or parsed changes nothing. When it does not parse, the reason gives the kind, line and column of the error and no text of the file. **Any other reason can repeat a key or a value of the file**, with `<email>` for an email, and every client reads it, the [read-only mode](../../mcp/docs/connect-a-client.md#modes) included.

## What a start passes over

These faults are told in `settings.reason` too, with the row, the line and the key but no value. The rows are judged as all patches leave them, so what a later patch mends is no fault. One whose line is not found, as in a group written without `group: true`, is not told. None stops the rest of the edit.

| Fault | What the Host does with it |
| --- | --- |
| An option of the wrong kind: a number as `id`, or a `disabled` that is neither a boolean nor a `!!js` expression, such as `no`, which YAML reads as a text | The next start leaves the row out |
| A row without an `id` | A start gives it one, by which nothing in the file can name it |
| A plain value, such as a text, among the rows of an `insert` | **The next start fails**, whatever a later patch does |
| A key that the Loader does not know, such as `accounts` beside `config`; beside `insert`, any key but `id` | No effect |
| Two patches of the file that both give a row a `config` | Only the last one counts. A patch that DSH skips, such as one with another `name` than the row's, gives none |
| A Schedule whose `project` is no workspace, neither of the file nor of the running `work` row | Each of its Firings is refused |

## When the file is missing

At first what it said last holds, for `machines` too, and `settings.reason` says so. After some ten seconds the file counts as removed, and the Host goes on as with no patches. So deleting it takes every setting back.
