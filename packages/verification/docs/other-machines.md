---
summary: Let another machine take Checks of the Host - set it up, read what it did, take it back
covers: [packages/verification/src/remote.ts]
related: ["[[packages/verification/docs/machine-calls]]", "[[docs/operations/add-a-machine]]", "[[packages/verification/docs/containment]]"]
---
# Checks on other machines

Part of [verification](../README.md). Code: `src/remote.ts`. A Check goes to the first machine in `machines` with a free place, and to the Host's own when there is none. The Host calls out over SSH; the other machine never calls the Host, listens on no port of its own and holds no queue. Both run Linux on the same processor architecture.

```yaml
- id: checks
  config:
    machines:
      - name: builder                          # what the record of a Check calls it
        ssh: checks@builder.example            # user@host, or a name in ~/.ssh/config
        checkout: /home/checks/System          # the checkout of System there
        node: /home/checks/node/bin/node       # its Node
        checks: 4                              # Checks at once there
        readable: [/home/checks/.local/share/git-core]  # optional, with the sandbox: paths there a Check may read
```

The number of Checks at once is `checks` of the [row `work`](../../work/README.md#settings) plus the places elsewhere. The Host's own machine never runs more than `checks` of them.

## Set up a machine

1. [Add the machine](../../../docs/operations/add-a-machine.md): an account of its own, its key, the pinned host key and a test of the connection. Keep every login out of that account: with the sandbox off a Check can read its home.
2. It needs `git`, `bwrap`, coreutils and what the Check itself uses. Its git must have the major and minor version of the Host's, its Node the major version. Compared are those that a Check finds, on the `PATH` of the Host and on the path below.
3. Clone System there and run `PATH=<directory>:$PATH corepack pnpm install --frozen-lockfile`, with the directory of the real Node that `node` names. Move this checkout when the Host moves to a release with another protocol. Until then its Checks run on the Host's machine, and the record says so.
4. Where the machine ends the processes of a user who logs out, run `loginctl enable-linger <user>`.
5. Try it as the user of the Host. Leave `sandbox` out when it is off, and put the machine's `readable` in when it has one:

   ```sh
   echo '{"request":"hello","protocol":3,"repository":"try","sandbox":{"network":true,"readable":[]}}' |
     ssh -o BatchMode=yes -o StrictHostKeyChecking=yes checks@builder.example \
     /home/checks/node/bin/node /home/checks/System/packages/verification/bin/check-machine.ts
   ```

   The answer names the protocol, the platform and the versions of git and Node. `unable` in it says why no Check can run there. Compare the versions with the Host's yourself.
6. Add the entry to the row and restart the Host: it reads `machines` [only at its start](../../host/docs/settings.md#what-applies-when). After the next Check there, `system work show --work <id>` names the `machine`, or says in `returned` why it came back.

A Check there finds the real directory of `node` first and then the `PATH` of a command over SSH, which may differ from that of a login shell: `ssh checks@builder.example 'command -v git'` shows it.

## Keep the machine usable

- **Processors.** `checks` counts Checks, not processors. To bound them, let `node` name an executable script, by an absolute path:

  ```sh
  #!/bin/sh
  exec taskset -c 0-15 /home/checks/node/bin/node "$@"
  ```

  A limit of the administrator, such as `CPUQuota=` on the user's slice, bounds the processor time too, but does not lower the number a test runner counts.

- **`/tmp`.** With the sandbox off, what the tests of a project leave there stays. Clean it by the machine's own means, such as an age in `tmpfiles.d`.

## With the sandbox on

The Check runs there in [the same containment](containment.md), built from that machine. `sandbox`, `network` and `env` of the row hold there. `readable`, `writable`, `hide` and `bwrap` name paths of the Host's machine and are not sent: only `readable` of the entry opens a path there, and nothing opens one to write. What `hide` names in `/usr` or `/etc` is not hidden there. The home of that account is hidden, but the Check sees every commit that machine keeps of the repository. Where the containment cannot be made, no Check starts there.

## Read why it came back

A command that failed or timed out there runs again on the Host's machine, and that run gives the Verdict: a failure there may only show a difference between the machines. In `work show`:

| Field | Says |
| --- | --- |
| `machine` | The Check ran there, and passed |
| `returned` | Which machines were asked before, and why the Check did not end there |
| `returnedStdout`, `returnedStderr` | The Artifacts with the end of the output there: `system artifact read --artifact <id>`. A missing tool or a path points to a difference between the machines |

When the Check could then not run on the Host's machine either, there is no Verdict and that output is not kept. What `ssh` printed goes only to the stderr of the Host, because it names addresses.

**A false pass is possible**: a test that skips itself for want of a tool passes there. Only git and Node are compared, so install what the Check looks for. There is also no branch, tag or `origin` there, the path of the checkout is longer (a Unix socket has room for 107 bytes), and `LANG` and the git settings are those of that account.

## Take it back

Remove the entry and restart the Host. `~/.system-checks` on the other machine can then be deleted. A record that names a machine is not read by a release that does not know the field ([update and go back](../../../docs/operations/update.md)).

## Tried

Over a real connection between two Linux machines, 28 of 29 Checks of this repository passed with the sandbox off; the other passed on the Host. Not tried over a real connection: a contained Check, and a repository of hundreds of MiB.
