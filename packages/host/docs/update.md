---
summary: What `host update` does in order, when it restarts the Host, and what a failed one leaves
covers: [packages/host/src/release.ts, packages/host/src/service.ts]
related: ["[[packages/host/docs/host-home]]", "[[packages/host/docs/launchd]]", "[[docs/operations/setup]]"]
---
# Update the install

Part of [host](../README.md). Code: `src/release.ts`, `src/service.ts`. How to use it and go back: [the setup guide](../../../docs/operations/setup.md#update-and-go-back).

The install is `source/`, `releases/`, `current` and `bin/system` in the [Host home](host-home.md#code). Only `host update` changes them. The launcher `bin/system` runs each command from the release that `current` names, with `SYSTEM_HOME` set to this home.

```sh
system update [--to <rev>]    # from a checkout: pnpm host update
```

`<rev>` is a branch of `origin` first, also when a tag has that name, then whatever git reads it as. Without it: `origin/main`.

1. **Lock.** One update per home; the Host serves meanwhile. Trials that killed updates left are removed.
2. **Fetch.** The first update clones `source/` from the origin of the running code, in at most 30 minutes. A fetch has 5.
3. **Release.** `releases/<commit>` becomes a worktree of `source/`, and its production dependencies are installed from the lockfile.
4. **Trial.** `host check` of the release boots in `system-trial-<random>`, on copies of your settings and `.credentials.yaml`. The copies go, also on SIGINT, SIGTERM or SIGHUP.
5. **Wait.** Without a limit, until no Work runs and none is being published.
6. **Switch.** `current` is renamed into place. The unit restarts, and the Host must answer ready from the new release as the unit's main process within 300 seconds.
7. **After.** The launcher and the links to the skills are written, and older releases removed.

It never reads or changes the store, the attachments or `accounts/`, and never writes a unit file: [how an installed one gets a new text](../../../docs/operations/setup.md#install-the-host).

## When it does not restart

It still switches, and exits 0:

| The Host | What the update does |
| --- | --- |
| Does not listen | Switches. If none answers at the end either, stderr says so |
| Is ready on the target | Leaves it |
| Runs from a checkout | Says so. It moves to the install when the unit of `system unit` is installed and restarted |
| Is not the unit's main process, or there is no `systemctl` | Says that whoever started it restarts it |

## When it fails

It exits 1, and `current` names what it named before. Two exceptions, which the message tells: after a failed restart it names the release the Host ran before; and when only `bin/system` could not be written, it names the new release.

| Cause | What to know |
| --- | --- |
| The fetch fails | It goes on only for a `--to` that is a full commit id `source/` holds, so the way back needs no remote. A failed clone leaves no `source/` |
| `<rev>` names no commit, or `source/` lacks a file of it | The message has the words of git |
| The release on disk was changed | It is replaced, unless `current` names it: a Host may run from it, so stop the Host or update to another commit |
| The trial fails | The message has the end of its stderr and only the `id` of each row `not mounted`, because it ran on your settings. `host check` from that commit with the same settings shows the field and the repair |
| A Host listens and does not answer 3 asks in a row | Run it again once the Host answers or is stopped |
| The Host stops listening during the wait | It is waited for, 300 seconds. If it is to stay stopped, run the update again: then it only switches |
| systemd cannot be asked | Use a login session of the user, or set `XDG_RUNTIME_DIR` |
| The restart fails, or the Host does not come up | `current` names `previous` again and the Host is restarted. Without a `previous` nothing is restarted again. The message says whether the Host answers |

Running a killed update again finishes it. One killed after it restarted the Host is not taken back by the next run. What to do step by step: [When something fails](../../../docs/operations/setup.md#when-something-fails).

A trial that a killed update left is not removed by an [older release](../../../docs/operations/setup.md#what-closes-the-way-back).

## What it prints

`{"release": "<commit>", "previous": "<commit>" | null, "restarted": true | false}` on stdout, and progress and errors on stderr. `previous` is the release to go back to: the one the Host ran, or the one `current` named when no Host answered from a release or it ran the target. It is `null` when that is the target too, or at a first update.

## Which releases stay

The target and `previous`. The others are removed only when a Host answered ready from a release before the switch and `previous` is known. Otherwise nothing shows which one works, and all stay.

## Links to the skills

Only an update of `~/.system` keeps them. Each leads through `~/.system/current`.

| Directory | Gets |
| --- | --- |
| `~/.agents/skills`; `~/.claude/skills` and `~/.gemini/config/skills` where `~/.claude` and `~/.gemini/config` are there | A link to each directory of `packages/mcp/skills`, and to each skill that the `development` Workflow [gives to Workers](../../work/README.md#what-system-gives-every-worker) |
| `~/.agents` | `AGENTS.md`, a link to `.agents/shared/AGENTS.md` |

A link into `current` that opens nothing is removed. Anything else stays, and stderr names it when it stands where a link belongs. A fault here is one line on stderr, and the update goes on.
