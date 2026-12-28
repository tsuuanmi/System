---
summary: How a Muse turn runs muse-cli, which reply is the answer, how long it waits, and where the login and the text are kept
covers: [packages/website/src/providers/muse/index.ts]
related: ["[[docs/operations/setup]]", "[[packages/website/docs/failures]]", "[[packages/runtime/README]]"]
---
# Muse

Part of [website](../README.md). Code: `src/providers/muse/index.ts`. The row reaches [muse.ai](https://muse.ai/), Meta's personal agent, through the command [muse-cli](https://github.com/nikships/muse-cli) (MIT, 0.3.35 read on 2026-12-21), which speaks to the Account's own VM. None of its code is taken. [Install it](../../../docs/operations/setup.md#a-muse-account).

**Muse acts on the apps that the Account has connected. An Account for System has none.**

1. The turn makes a [private home](#the-private-home) with the login.
2. `session-start` opens a side chat. The main chat and other side chats are never read or touched.
3. `send` gives the text once and returns the first finished reply.
4. `history` reads the side chat until the answer has settled.
5. `session-delete` deletes the side chat, whatever the end, and the home is removed.

Each command runs in a [process namespace](../../runtime/README.md#the-process-namespace) that ends with the turn or the Host. It gets `HOME`, `PATH`, `LANG`, the `MUSE_*` variables and the mark `SYSTEM_ATTEMPT`, and nothing else.

## Which reply is the answer

The first reply may only announce the work, so the answer is the last finished reply after the send. These are no replies: a message without text, one the agent pushes of its own, and one whose status is a word for a failure (`FAILED` in the source; a guess, not read from muse.ai). Any other status but `completed`, or none, means still being written. When no finished reply is left, the Attempt is `overloaded`.

| Step | Answer |
| --- | --- |
| Asks for [a report](failures.md#when-an-answer-is-no-report) | The last reply with a quotation line, else the last that is a report. A closing message does not replace it |
| Any other | The last reply; but when it has the form of no report and an earlier one has more than 300 characters, the last such one |

## How long it waits

- **Settled:** no new event for `settleSeconds`, and no reply still being written. More text in a reply, and its end, do not restart this quiet.
- **Reads:** every 5 seconds, or every `settleSeconds` when that is shorter, at least 1.
- **The end of the wait:** `waitSeconds` after the send, or 15 seconds before the time limit of the Attempt, whichever is first. It can come one pause earlier. A finished reply that is still settling is then the answer; one still being written is `overloaded`.
- **While no reply is a report** in a step that asks for one, it reads on until a report comes, 5 minutes of quiet pass with no reply still being written, or the wait ends. Then a reply's first text and a change of its status restart the quiet too, and a quiet chat is read only every 30 seconds, so a report can be seen up to 30 seconds late. Without a report the Attempt is `overloaded`.

A change of the machine's clock does not move these times. The reason gives the seconds waited since the send.

## When a command fails

| muse-cli says | Result |
| --- | --- |
| `auth error`, gateway status 401 or 403 | `signed-out` |
| Gateway status 429 | `quota` |
| "Muse's gateway refused the WebSocket connection (HTTP 429)" | `overloaded`: a refused connection, no limit |
| `usage:`, another 4xx but 408 and 409 | A plain failure |
| Any other failure, or no reply in time | `overloaded` |
| Output that cannot be read | A plain failure |

**A failed read** after the reply came is made again at the next pause when it is `overloaded` or printed no JSON. It neither restarts the quiet nor ends the wait, and the log counts such reads. If the last read before the end of the wait fails, the Attempt fails for its reason. Any other failure of a read ends the Attempt at once.

**A cancel** stops the command or the pause. All tries to delete the side chat then have 15 seconds together; the chat may stay, and the log says so.

## The private home

`system-muse-<hash of the Attempt's ID>-<six random characters>` in the [Host home](../../host/README.md#the-host-home), readable by the Host's user alone. It holds the login as `.config/muse-cli/cookies.txt` (mode 600). The turn removes it, the login first. What cannot be removed is named on the Host's stderr and costs no answer.

After a killed Host, the next one settles the Attempt:

1. It ends what carries the Attempt's mark. While such a process is left, it answers `false` and touches no home.
2. It removes the homes of that Attempt in the Host home and in its temporary directory (`TMPDIR`, else `/tmp`), where older releases make them. It waits 10 seconds at most; the removal goes on after the answer.

A link, a directory of another user and the home of another Attempt are left alone. **Remove by hand** a home in a temporary directory that this Host does not use, and one in the Host home when an older release settled the Attempt: it does not look there.

## The text is not on a command line

Every user of a machine can read command lines, and `muse-cli` takes the text only as an argument. So `send` starts the Python interpreter of the command with a small launcher, which reads the text from stdin and runs the script inside the same process. The `command` must therefore be a readable, executable Python script whose first line is `#!<path to python>` or `#!/usr/bin/env python3`. A shell wrapper or a compiled program fails as `overloaded` before anything is started.

## The longest text

`muse-cli` sends a text as one encrypted message of at most 65,535 bytes and does not split it. A text over 64,511 bytes is `too-long` before `muse-cli` is started. The count is that of JSON with everything outside printable ASCII escaped: a newline or a quote takes 2 bytes, `é` or `中` 6, an emoji 12. The reason gives the size and the limit.
