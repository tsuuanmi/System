---
summary: How the operator changes a row, which edits apply while the Host serves, what `settings.reason` says, and when an Account is tried again
covers: [packages/host/src/settings.ts]
related: ["[[packages/host/docs/rows]]"]
---
# Settings

Part of [host](../README.md). Your settings go in `cordis.patch.yml` in the Host home: a list of patches over the [Profile](rows.md), in DSH's patch format.

```yaml
- id: work                # change a row of the Profile
  config:
    workspaces:
      - path: /home/me/workspaces/project
        check: { name: check, run: 'npm ci && npm test' }
- insert:                 # add rows
    - { id: example, name: '@example/plugin' }
```

**The `config` of a patch replaces the whole config of the row.** A file that cannot be applied stops the boot.

## What applies when

The Host reads the file every half second and applies an edit once two reads are alike.

| Edit | Applies |
| --- | --- |
| Config of `schedule` or a Worker row | Live. A running Attempt goes on |
| Config of `ui` or `mcp` | Live: its processes start again |
| Config of `machines`, a `submit` entry of `mcp`, and `disabled` on either row itself | At the [next request](other-machines.md), whatever `pendingRestart` says. `mcp` that was disabled when the Host started is turned on by the next restart |
| Config of any other row, such as `work`; a row added or removed, its plugin, any other `disabled` | At the next restart |

`settings.pendingRestart` of `host.status` names the rows that wait for a restart.

**Deleting the file takes every setting back** after some ten seconds.

## When an edit is refused

A row that refuses its edit goes on with the config it has, and the other rows still apply. A file that does not parse changes nothing. `settings.reason` names each fault but the ones [below](#what-a-start-passes-over) that it does not tell. **It can repeat a key or a value of the file**, and every client reads it, a read-only one included.

- Checked at once, also when it waits for a restart: the config of `schedule`, `machines`, `ui`, `mcp`, `work` and the Worker rows.
- The check of `claude-code` and `codex` makes the login directory of each Account that the row lists, also when the edit is taken back.
- Checked only at the restart: that of every other row. A disabled row is not checked.
- No refusal: a credential name that `.credentials.yaml` lacks. Its Account becomes `signed-out`.

## What a start passes over

`settings.reason` tells such faults by the row, without a line:

- An option of the wrong kind, such as a number as `id`, or `disabled: no`, which YAML reads as a text: the next start leaves the row out.
- A plain value among the rows of an `insert`: **the next start fails**.
- A row without an id: it works, but `pendingRestart` does not name it and no patch reaches it. One in a group that only a later patch makes a group is not told.
- An Account that two rows list, when an edit of a Worker row waits for a restart: **the next start fails**.
- A Schedule whose `project` is no workspace and had no directory under `projects/` when the file was read. That is a warning: a Firing is refused only while there is none.
- Two patches that both give a row a `config`: only the last one counts.

It does not tell an unknown key, such as `accounts` beside `config`, or a `config` beside `insert`: it has no effect.

## Marks of an Account

While an Account has a mark, a step goes to another Account or [waits](../../work/docs/routing.md#wait-for-an-account); with none left it fails.

| Mark | Why | Until the first of |
| --- | --- | --- |
| `signed-out` | Its login was refused | Its login changes, its [rest](../../work/docs/accounts.md#how-long-an-account-rests) ends |
| `paused` | The provider blocked another Account | [The pause ends](../../work/docs/accounts.md#when-a-provider-blocks-an-account) |
| `resting` | An overloaded answer | Its rest ends |
| `over` | Out of quota | 30 minutes, its window resets, its rest ends. Where the quota cannot be asked: the reset, or the rest when none is known |

To clear one sooner, remove the Account from its row and save. When `system worker list` no longer names it, add it back. A restart clears `signed-out` and `over`, and keeps `paused` and `resting`.

**Never remove the only Account of `claude-code`**: while the row lists none, its steps run on [your own login](../../runtime/docs/settings.md). Restart the Host there. The Host does not read your own login, so signing in again does not end its mark: its rest or a restart does.
