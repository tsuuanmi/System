---
summary: How System calls a program of its own on another machine, and how a call fails
covers: [packages/work/src/ssh.ts, packages/work/src/elsewhere.ts]
related: ["[[packages/verification/docs/other-machines]]"]
---
# Calls to another machine

Code: `src/ssh.ts`, `src/elsewhere.ts`. Each request is one `ssh` call to a program of System there, with one JSON object on stdin and one on stdout. The other machine never calls. [Checks](../../verification/docs/other-machines.md), [Attempts](../../runtime/docs/other-machines.md) and [website turns](../../website/docs/other-machine.md) each have a protocol of their own.

- **The entry of a machine** has `name`, `ssh`, `checkout` and `node`; each row adds its own fields.
- **The options of ssh** are fixed (`OPTIONS`): no prompt, only a known host key, 10 seconds to connect, lost after 15 seconds of silence, nothing forwarded. The port and the key come from the operator's `~/.ssh/config`.
- **ssh is given** only `PATH`, `HOME`, `SSH_AUTH_SOCK` and, for a Check and a website turn, the mark of the Attempt, so a `SendEnv` finds nothing to send.
- **A commit** travels as a git bundle of at most 256 MiB.

A call fails with `Silence` when the connection failed or was lost, or no answer came in time: **nothing is known of what the program did**. No message holds output of `ssh`, which names addresses; it goes to stderr.
