---
summary: The requests the Host sends a machine that takes Checks, what stays there, and what silence means
covers: [packages/verification/src/protocol.ts, packages/verification/bin/check-machine.ts, packages/verification/src/remote.ts]
related: ["[[packages/verification/docs/other-machines]]", "[[packages/work/README]]"]
---
# The calls to a machine

Part of [verification](../README.md). Code: `src/protocol.ts`, `bin/check-machine.ts`. Each request is one `ssh` call with one JSON object on stdin and one on stdout. The options of `ssh` are in [work](../../work/docs/other-machines.md).

| Request | What it does |
| --- | --- |
| `hello` | Removes what was left behind, then tells the protocol, the versions, whether Checks can run there and which commits it has |
| `start` | Starts the Check, which outlives the connection. The same Attempt ID again starts nothing, and after a `stop` it is refused |
| `status` | `running`, `done`, `gone` (ended without a result) or `unknown` |
| `fetch` | The result, as often as it is asked |
| `stop` | Marks the Attempt as stopped, ends the Check and removes the rest of it. May be repeated |

Raise `PROTOCOL` with each change to a request or an answer, to what one means, or to how the program runs a Check.

**What travels.** There: the commit as a git bundle without what that machine has, a digest that names the repository, the Attempt ID, the name, command and limit of the Check, `env` of the row, and with the sandbox `network` and `readable`. Back: the exit and the last 16 KiB of each stream. No login, home or variable of the Host goes along. A bundle over 256 MiB, or one that takes more than 5 minutes to make, is not sent.

**What is checked there.** An Attempt ID that is no plain name, and a bundle with another commit than the one asked for, are refused.

## When the machine is silent

- A call has 30 seconds, also the `hello` that removes what an earlier Check left there. A large checkout can take longer: then this Check runs on the Host's machine, and the removal goes on. A `start` has 1 second more for each 256 KB.
- The Host asks again until 120 seconds after the last answer. Then the Check runs on the Host's machine and waits there for a place. A call begun before that may finish: the start of the largest bundle can take about 20 minutes.
- It does so at once when the machine cannot be reached before the start, or its answer is no clean result: another protocol, platform, git or Node, a refusal, a Check that was lost, ended from outside or ran 300 seconds past its limit, broken JSON, or a result of another Check.
- Before anything was started, the next machine with a free place is asked. After a start it is not. A late result is never read.
- The place there stays taken until the machine confirms the stop, or the limit of the Check and 300 seconds have passed.

## What stays there

In `~/.system-checks`: `attempts/<ID>` and the checkout in `tmp` until the stop; an empty file `stopped/<ID>` for each stop; and `repositories`, which save sending commits again. They grow, and can be deleted while no Check runs.

A machine that did not hear the stop cleans up at the next `hello`: an Attempt whose limit passed more than an hour ago goes, with its processes, and a file in `stopped` goes after a day. A machine that is asked nothing more keeps what it has.

Files that cannot be deleted there change no result. The Host names them on its stderr, `checks: <machine>: Attempt <ID>: files cannot be deleted there and stay in <scratch directory>`. Delete them there; the next `stop` or `hello` removes the rest. When the mark of a stop cannot be written, as on a full disk, the Attempt is removed all the same, and the Host asks again until the mark is there.

After a restart the Host asks each machine once to stop the Checks of the earlier Host, and then counts all places as free. Where one did not answer, more Checks than `checks` can run there for a while. Their results are never read.
