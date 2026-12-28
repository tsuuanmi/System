---
summary: Let another machine run Attempts of an Account - set it up, read where an Attempt ran, take it back
covers: [packages/runtime/src/remote.ts]
related: ["[[packages/runtime/docs/machine-calls]]", "[[docs/operations/add-a-machine]]", "[[packages/verification/docs/other-machines]]"]
---
# Attempts on other machines

Part of [runtime](../README.md). Code: `src/remote.ts`. An Account of `claude-code` can have its Attempts run on a second Linux machine, with the same run, settlement and sandbox as on the Host's. The Host calls out over SSH and holds the only record.

**You say which machines may have a login and a repository**: the Account names the machines, and each machine lists its repositories. No other machine is sent the token or the repository, but for [an address that changes between two calls](machine-calls.md#which-machine-answers).

## Set up a machine

1. [Add the machine](../../../docs/operations/add-a-machine.md). The operator's own word is needed for each Account whose token goes there. It runs Linux, as the Host does.
2. It needs git, `flock`, `bwrap`, the Claude Code CLI and what the repository's tests need; with `sandbox: true` also `socat` and git 2.31 or later. Clone System there and install its packages as in step 3 [for Checks](../../verification/docs/other-machines.md#set-up-a-machine). Its `PROTOCOL` (`src/machine-protocol.ts`) has to be that of the Host's release.
3. Give it a right clock, by which a quota reading made there is dated, and an `/etc/machine-id` of its own. Clones and containers can share one, and then have one `id` when they share a home or a copy of it.
4. Where the machine ends the processes of a user who logs out (`KillUserProcesses=yes`), run `loginctl enable-linger <user>`: an Attempt goes on after the call that started it.
5. Name it on the row, and in each Account whose Attempts go there:

   ```yaml
   - id: claude-code
     config:
       accounts:
         - { ref: claude-code/2, tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2, machine: builder }
       machines:
         - name: builder                               # what logs and reasons call it
           ssh: system-builder                         # as ssh takes it
           checkout: /home/system/System               # the checkout of System there
           node: /home/system/node/bin/node            # its Node
           repositories: [/home/me/workspaces/System]  # on the Host's machine; at least one
           attempts: 2                                 # optional: its places
           command: /home/system/.local/bin/claude     # from here on optional, and of that machine
           root: /home/system/.sw
           allowWrite: [/home/system/store]
           commandHome: /home/system/worker
   ```

6. Submit a Work for a listed repository and read the first line of the log of its Attempt.

For several machines give each an entry and the Account a list: `machine: [builder, second]`.

- `command`, `root`, `denyRead`, `allowWrite`, `allowedDomains`, `allowLocalSockets`, `allowNestedNamespaces` and `commandHome` mean what they do [on the row](settings.md). **One that is left out has its default there, never the value of the row.** `sandbox`, `model` and `timeoutMinutes` are those of the row.
- `command` is looked up on the `PATH` of a command over SSH, which can be shorter than that of a login.
- Refused with the field: a name listed twice, an Account that names no entry, an entry without repositories, `machines` on macOS. An entry that no Account names is allowed.

## Where an Attempt runs

On the first machine, in the order of the Account, that lists the repository, has a free place and takes the Attempt; else on the Host's own. The Host's own also runs a step without a repository, one whose repository is listed nowhere, an Account without a token, and the quota reading. **Once a machine may have begun an Attempt, it runs nowhere else.**

| First line of the log | Means |
| --- | --- |
| `[this Attempt ran on the machine <name>]` | It took it. `, because the machine <other> did not take it: <why>` names those passed over |
| `[this Attempt ran on the Host's machine, because ...]` | Each machine was passed over |
| That of any Attempt | No machine was asked |
| None | It was cancelled before it ran anywhere |

A machine is passed over when its places are taken, it could not be reached at the first call, speaks another protocol, cannot run an Attempt, refused the start and holds nothing of it, when the commits could not be bundled, or when a `.gitattributes` in the commit gives the filter `lfs`.

`attempts` counts the Attempts of this Host there, those of all Accounts together, and neither its Checks nor what else runs there. A place stays taken over a restart of the Host, until the machine has said that the Attempt ended. Without `attempts` there is no limit but that of the Accounts, so a machine named after such a one gets only what that one does not take. When `name` and `ssh` of an entry both change while an Attempt runs, that Attempt no longer counts. A file in `elsewhere/` that cannot be read takes a place on every machine.

## Read a reason

| Reason | Means |
| --- | --- |
| `its runner on the machine <name> ended: ...` | The runner was killed or the machine started again. It counts as `overloaded`: the step goes on from the files at another Worker, or at this one after a rest. The Account rests, also for repositories that are not listed |
| `the change <commit> from the machine <name> is refused: <why>` | It was not one commit on the base, had another tree, or its bundle could lack content |
| `the result of the machine <name> could not be taken: <why>` | Six tries failed, as on a full disk |
| `... cannot be sent: it needs <n> bytes ...` | The change is over 32 MiB |
| `... its files stay on the machine <name> in <path>` | [Take them out there](files-that-stay.md) |

A change that was refused, too large or not taken stays there, under `refs/system/attempts/<Attempt ID>` of the repository there, for 7 days after the limit of the Attempt.

## Take it back

In **one** edit, take `machine` out of each Account that names the entry, and the entry out of `machines`, or the whole key with the last one. With the entry alone taken out, or `machines:` left empty, the edit is refused, and a Host that starts with that file does not serve. An Attempt that is still there is settled all the same. Then delete `~/.system-workers` there.

## When a machine never comes back

Its Attempt waits without an end, and so do its Work and its place. That is so too when it keeps refusing `status` or `stop`, answers in a wrong shape, or has another `id`, because it lost `~/.system-workers` or its `/etc/machine-id` changed. Put the checkout there right first. Once you know that nothing runs there any more, or never will be read:

1. Stop the Host.
2. Delete `elsewhere/<Attempt ID>.json` in the Host home.
3. Start the Host. It settles the Attempt as lost with nothing kept, and the step begins again, or a [cancelled Work](../../work/README.md#cancelling) ends.

Should the machine come back, its Attempt runs to its limit at most, in its own worktree, and nobody takes its result.

## What differs there

- The Worker sees no branch and no `origin/dev`: commits have their hashes. The `info/exclude` of the Host's repository is not sent, so a file that only it ignores is part of the change.
- An Attempt that adds the filter `lfs` itself can end `succeeded` with pointers whose files stay there.
- With `sandbox` off, a command can read and write what the user there can, `~/.system-workers` included.
- Each machine that is off costs an Attempt 10 seconds, and each one that hangs a minute.
- **A [backup](../../host/README.md#backup) does not hold `elsewhere/`.** A restored Host settles such an Attempt as its own, and the step can begin again while the first still runs ([before the first start](../../../docs/operations/recovery-and-releases.md#back-up-and-restore)).

Tested with stand-ins for the CLI and `ssh` on one machine. **Not verified**: a run with the real CLI, a run on a second machine and over SSH, and `sandbox` on with the real CLI there.
