---
summary: What `host update` does in order, when it restarts the Host, and what a failed one leaves
covers: [packages/host/src/release.ts, packages/host/src/service.ts]
related: ["[[packages/host/docs/host-home]]"]
---
# Update the install

Part of [host](../README.md). How to use it and go back: [the setup guide](../../../docs/operations/update.md). Only `host update` changes `source/`, `releases/`, `current` and `bin/system` in the [Host home](host-home.md).

```sh
system update [--to <rev>]    # from a checkout: pnpm host update
```

`<rev>` is a branch of `origin` first, then whatever git reads it as. By default `origin/main`.

1. **Fetch.** The first update clones `source/` from the origin of the running code.
2. **Release.** `releases/<commit>` becomes a worktree of `source/`, with its production dependencies from the lockfile.
3. **Trial.** `host check` of the release boots in `system-trial-<random>`, on copies of your settings and `.credentials.yaml`. The copies are then removed, those of a killed update by the next.
4. **Wait.** Without a limit, until no Work runs and none is being published. The update ends without a switch when a Host that listens leaves 3 questions in a row unanswered, or when one that answered before stays away for 300 seconds. Where no Host listened from the start, it goes on.
5. **Switch.** `current` names the new release, and the unit restarts. The Host must answer ready from it within 300 seconds.
6. **After.** The launcher, which puts its Node and `tools/bin` of the home first on `PATH`, and the links to the skills are written. All releases but the target and `previous` are removed, if a ready Host answered from a release before the switch and `previous` is known; else none.

It never reads or changes the store, the attachments or `accounts/`, and never writes a [unit file](../../../docs/operations/install.md).

It prints `previous`, the release to go back to, or `null` when none is known.

## When it does not restart

It still switches, and exits 0, when no Host listens, when the Host is ready on the target, or when the unit does not run the Host. In the last case whoever started that Host restarts it. One from a checkout moves to the install with the unit of `system unit`.

## When it fails

It exits 1, and `current` names what it named before. The message tells two exceptions: after a failed restart it names the release before, where there is one; when only `bin/system` could not be written, the new one.

- **The fetch fails**: name a full commit id that `source/` holds with `--to`. The way back needs no remote.
- **The release on disk was changed, and `current` names it**: update to another commit first, then to this one. To stop the Host, as the message also says, does not help.
- **The trial fails**: `host check` from that commit with the same settings shows the field and the repair.

Run a killed update again to finish it. One killed after the restart is not taken back. More: [When something fails](../../../docs/operations/when-something-fails.md#an-update).

## Links to the skills

Only an update of `~/.system` keeps them. `~/.agents/skills`, and the skill directories of Claude Code and Gemini where those are set up, get links to the skills for clients and to those [given to Workers](../../work/docs/run-an-attempt.md#what-the-worker-is-given). `~/.agents/AGENTS.md` leads to `.agents/shared/AGENTS.md`. Your own files there stay.
