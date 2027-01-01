---
summary: How another machine takes Checks of the Host, from its set-up to its end
covers: [packages/verification/src/remote.ts, packages/verification/src/protocol.ts, packages/verification/bin/check-machine.ts]
---
# Checks on other machines

A Check goes to the first machine in `machines` with a free place, else to the Host's own. The Host calls out over SSH; the machine never calls it. Both run Linux on the same processor architecture.

```yaml
- id: checks
  config:
    machines:
      - name: builder                          # its name in the record of a Check
        ssh: checks@builder.example            # or a name in ~/.ssh/config
        checkout: /home/checks/.system/worker  # the checkout of System there
        node: /home/checks/system-worker/tools/node  # its Node
        checks: 4                              # Checks at once there
        readable: [/home/checks/data]          # optional, with the sandbox
```

## Set up a machine

1. [Add the machine](../../../docs/operations/add-a-machine.md), with an account of its own. **Keep every login out of that account**: with the sandbox off a Check can read its home.
2. Install System there, with the git version of the Host and the commit it runs (`root` in `system host status`). `builder` is the machine's name in `~/.ssh/config`:

   ```sh
   ssh builder 'curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash -s -- --role worker --git <version> --to <commit>'
   ```

   It puts the checkout into `~/.system/worker`, and Node and, where the system's differs, a git of the Host's major and minor version into `~/system-worker`; it builds 2.55 only. Before it changes anything it stops for another version, for a build that lacks something, which it names, and for a git in `~/system-worker/git` that does not fit and that it did not build. It tries the program for Checks and prints the entry. `--check` only looks. Run it again when the Host moves to a release with another protocol: until then its Checks run on the Host's machine.
3. Install what the Check itself uses.
4. Where the machine ends the processes of a user who logs out, run `loginctl enable-linger <user>`.
5. Try it as the user of the Host. Leave `sandbox` out when it is off, and put the machine's `readable` in when it has one:

   ```sh
   echo '{"request":"hello","protocol":4,"repository":"try","sandbox":{"network":true,"readable":[]}}' |
     ssh -o BatchMode=yes -o StrictHostKeyChecking=yes checks@builder.example \
     /home/checks/system-worker/tools/node /home/checks/.system/worker/packages/verification/bin/check-machine.ts
   ```

   `unable` in the answer says why no Check can run there. Compare the versions with the Host's yourself.
6. Add the entry to the row and restart the Host.

A Check there gets the directory of `node` and the `PATH` of a command over SSH, not of a login shell.

`checks` does not bound processors: for that let `node` name an executable `#!/bin/sh` script, by an absolute path, that runs `exec taskset -c 0-15 /home/checks/system-worker/tools/node "$@"`. With the sandbox off, clean its `/tmp` yourself.

## When a machine is silent

One that gives no answer for 120 seconds counts as silent: the Check then runs on the Host's machine. Its place there is free again once the machine has confirmed the stop, or, counted from then, after the limit of the Check plus 300 seconds.

## When a Check runs twice

An Attempt of a Check has at most two runs that end with a result, on all machines together:

| On the other machine | On the Host's |
| --- | --- |
| It passed | It does not run |
| It ended there without a pass | It runs once |
| It could not run there, was lost, or the machine fell silent | It runs, and [once more](../README.md#contract) when it does not pass |

`returned` of the `check` in `system work show --work <id>` gives each reason, such as `builder: it could not be reached; this machine: the command did not pass: exit status 1`. `returnedStdout` and `returnedStderr` are the Artifacts with the output of the run that ended without a pass and did not count, on whichever machine it was.

## With the sandbox on

The Check runs there in [the same containment](containment.md), built from that machine. `sandbox`, `network` and `env` of the row hold there. `readable`, `writable`, `hide` and `bwrap` do not: only `readable` of the entry opens a path, nothing opens one to write, and **what `hide` names in `/usr` or `/etc` is not hidden there**. The Check sees every commit that machine keeps of the repository.

## What differs there

**No branch, no tag and no `origin` is there**, only commits under `refs/checks/` with what they reach: this one, and those kept from earlier Checks.

**A false pass is possible**: a test that skips itself for want of a tool passes there. Only git and Node are compared, so install what the Check looks for.

## What goes there and stays

The Host sends commits, the command and `env` of the row, so **a secret in `env` goes along**. No login, home or other variable of the Host does.

`~/.system-checks` there keeps commits in `repositories`. They grow, and can be deleted while no Check runs. A later Check removes what a lost one left.

Raise `PROTOCOL` in `src/protocol.ts` with each change to a request or an answer, to what one means, or to how the program runs a Check.

## Take it back

Remove the entry and restart the Host. `~/.system-checks` on the other machine can then be deleted. A record that names a machine is not read by a release that does not know the field ([update and go back](../../../docs/operations/update.md)).
