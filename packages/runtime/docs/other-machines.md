---
summary: Let another machine run Attempts of an Account - set it up, read where an Attempt ran, what is sent and stays there, take it back
covers: [packages/runtime/src/remote.ts, packages/runtime/src/machine-protocol.ts, packages/runtime/bin/worker-machine.ts]
related: ["[[docs/operations/add-a-machine]]", "[[packages/work/README]]", "[[packages/verification/docs/other-machines]]"]
---
# Attempts on other machines

Part of [runtime](../README.md). An Account of `claude-code` can have its Attempts run on another Linux machine, with the same run, settlement and sandbox. The Host calls out [over SSH](../../work/docs/other-machines.md) and holds the only record. **You say which machines may have a login and a repository.** Not yet run with the real CLI or on a second machine.

## Set up a machine

1. [Add the machine](../../../docs/operations/add-a-machine.md). The operator's own word is needed for each Account whose token goes there.
2. It needs git, `flock`, `bwrap`, the CLI and what the repository's tests need; with `sandbox: true` also `socat` and git 2.31 or later. [Install System there as for Checks](../../verification/docs/other-machines.md#set-up-a-machine), at the Host's release. The sandbox hides `~/.system` there from commands, except a `commandHome` in it, such as `~/.system/workers`, which they can write. So what they run stays in `~/system-worker`, which is never the `commandHome`: commands could replace the programs in it.
3. Give it a right clock and an `/etc/machine-id` of its own.
4. With `KillUserProcesses=yes` there, run `loginctl enable-linger <user>`.
5. Name it on the row, and in each Account whose Attempts go there:

   ```yaml
   - id: claude-code
     config:
       accounts:
         - { ref: claude-code/2, tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2, machine: builder }
       machines:
         - name: builder
           ssh: system-builder                         # the ssh name
           checkout: /home/system/.system/worker       # of System, there
           node: /home/system/system-worker/tools/node
           repositories: [/home/me/workspaces/System]  # paths on the Host
           attempts: 2                                 # optional; default no limit
   ```

6. Submit a Work for a listed repository and read the first line of the log of its Attempt.

An entry can also have `command`, `root`, `denyRead`, `allowWrite`, `allowedDomains`, `allowLocalSockets`, `allowNestedNamespaces` and `commandHome`, as [on the row](settings.md), with paths of that machine. **One that is left out has its default there, never the value of the row.** `sandbox`, `model` and `timeoutMinutes` are those of the row.

## Where an Attempt runs

On the first machine, in the order of the Account, that lists the repository, has a free place and takes it; else on the Host's own. The first line of the log says where, and why a machine was passed over. **Once a machine may have begun an Attempt, it runs nowhere else.**

- **Lost contact is no end.** The Host asks again without an end, and the Attempt holds its Slot, Account and place. A link too slow for the bundle of commits has the same effect.
- A file in `elsewhere/` of the Host home that cannot be read takes a place on every machine.
- The change is taken only as one commit on the base, and up to 32 MiB. One that was not taken stays there for 7 days after the limit of the Attempt, under `refs/system/attempts/<Attempt ID>`.
- `info/exclude` of the Host's repository is not sent, so a file that only it ignores is part of the change. An Attempt that adds the filter `lfs` itself can end `succeeded` with pointers whose files stay there.

## What is sent and stays there

The base with its history, the texts of the Task, the Memory and the evidence, and the token. The Worker there sees neither a branch nor `origin/dev`.

- **The token** is written to no file and no command line, and is sent only once the machine has answered with its `id`. Only when the address changes between those two calls does another machine get it.
- The result has `[token]` where the CLI printed it. **Not found is** one in pieces or in another encoding, one cut off because the CLI ended, or one in the Worker's change, another file or the CLI's session file, which stays there.
- `~/.system-workers` there holds the results, the CLI's directory of each Account, and `repositories`, which **grows**: delete that while no Attempt is kept. With `sandbox` off a command can read and write all of it; with it on it can read `repositories`.
- A provider's block seen there comes back as a plain sign-out, and does not pause the provider.
- `<directory> is there already` in a reason: no request removes that directory. Take out what you need and remove it there.

## Take it back

In **one** edit, take `machine` out of each Account that names the entry, and the entry out of `machines`, or the whole key with the last one. An edit that takes out the entry alone is refused, and a Host that starts with that file does not serve. Once no Attempt is there, delete `~/.system-workers` there.

## When a machine never comes back

Its Attempt waits without an end, also when the machine keeps refusing `status` or `stop`, or lost its `id`: `~/.system-workers` or `/etc/machine-id` changed. Put the checkout there right first. Once you know that nothing runs there any more, or never will be read:

1. Stop the Host.
2. Delete `elsewhere/<Attempt ID>.json` in the Host home.
3. Start the Host. It settles the Attempt as lost with nothing kept, and the step begins again.

**A [backup](../../host/docs/backup.md) does not hold `elsewhere/`.** After a restore the step can begin again while the first still runs ([before the first start](../../../docs/operations/restore-a-backup.md)).
