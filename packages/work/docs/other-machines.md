---
summary: How System calls a program of its own on another machine, and how a call fails
covers: [packages/work/src/ssh.ts, packages/work/src/elsewhere.ts]
related: ["[[packages/verification/docs/machine-calls]]", "[[packages/runtime/README]]", "[[packages/website/README]]"]
---
# Calls to another machine

Part of [work](../README.md). Code: `src/ssh.ts`, `src/elsewhere.ts`. Each request is one `ssh` call to a program of System there, with one JSON object on stdin and one on stdout. The other machine never calls. Each caller has a protocol of its own: the program, its number, the shape and length of each answer, and the time of each call. There are three: [Checks](../../verification/docs/other-machines.md), [Attempts of Claude Code](../../runtime/README.md#an-attempt-on-another-machine) and [website turns](../../website/README.md#turns-on-another-machine).

- **The entry of a machine** has `name`, `ssh`, `checkout` and `node`; each row adds its own fields.
- **The options of ssh** are fixed (`OPTIONS`): no prompt, only a known host key, one attempt of 10 seconds to connect, lost after 15 seconds of silence. Nothing is forwarded, no connection is shared and no local command runs. The rest, such as the port and the key, comes from the operator's `~/.ssh/config`.
- **ssh is given** only `PATH`, `HOME`, `SSH_AUTH_SOCK` and, for a Check and a website turn, the mark of the Attempt. So a `SendEnv` finds nothing to send.
- **A commit** travels as a git bundle. It is made without what the other side says it has, and nothing is written to the repository. Over 256 MiB, or the smaller limit of the caller, it is `TooLarge`. The caller's time limit and an abort end git and what it started.

| A call fails with | It means |
| --- | --- |
| `Silence` | The connection failed or was lost, or no answer came in time. Nothing is known of what the program did |
| `Refused` | The program will not or cannot; `refused` holds its words |
| Another error | An answer that cannot be used, as of another protocol, or an `ssh` that did not start |

No message holds output of `ssh`, which names addresses. It goes to stderr, unless the call is `quiet`.

`src/elsewhere.ts` holds what the programs there that carry a Check or an Attempt do alike: the files of an Attempt, a runner that runs once and outlives the connection, a stop that is marked before it is carried out, and the removal of what was abandoned.
