---
summary: What the Host asks the program on another machine about an Attempt, what proves its end, and what is kept there
covers: [packages/runtime/src/machine-protocol.ts, packages/runtime/bin/worker-machine.ts, packages/runtime/src/remote.ts]
related: ["[[packages/runtime/docs/other-machines]]", "[[packages/work/README]]", "[[packages/verification/docs/machine-calls]]"]
---
# The calls to a machine

Part of [runtime](../README.md). Code: `src/machine-protocol.ts`, `bin/worker-machine.ts`, `src/remote.ts`. Each call is one JSON object on stdin and one on stdout, [over SSH](../../work/README.md#calls-to-another-machine), and may be sent twice. What cannot be done is `{"refused": "<why>"}`.

| Request | What it does |
| --- | --- |
| `hello` | Gives the protocol, the `id` of the machine, its versions, `unable` with the reason when no Attempt can run, and the newest 64 commits it has. First it removes what was abandoned |
| `start` | Takes the config with one Account, its token, the request and a bundle of the commits the machine lacks. It answers once a runner lives, which outlives the connection. Sent again it starts nothing; after a `stop` or `remove` it is refused. When no runner begins within 20 seconds it is refused, nothing is left running, and it may be sent again |
| `status` | `running`, `done`, `gone` (the runner ended without a result) or `unknown` (nothing of it is there). Refused when that cannot be told yet |
| `stop` | Ends the Attempt as a cancel does; its files have 12 seconds. It settles what a dead runner left. The result stays for `fetch` |
| `fetch` | The result, and the change as a bundle on the base, made anew by each call |
| `remove` | Ends the Attempt and removes its files, its worktree and its refs. Refused while git cannot delete a ref; the next one deletes the rest. The CLI's session file stays, for [a repair](go-on-in-a-session.md) |

**What proves an end**: only the answers to `stop` and `remove`. After `gone` processes of the CLI can remain, and after `unknown` a `start` still on its way can run. Where the stop cannot be marked, as on a full disk, both end the Attempt and are refused: ask again until they are not.

## What the Host does

1. It writes `elsewhere/<Attempt ID>.json` in the Host home before the first `start`: the machine, its address and its `id`. While the file is there, only that machine says that the Attempt ended.
2. It asks `status` again and again, at most 10 seconds apart.
3. It takes the change, checks that it is one commit on the base with the named tree, pins it here, and only then sends `remove`. Then the file goes.

| What happens | What the Host does |
| --- | --- |
| No answer, or one of a wrong shape | **Lost contact is no end.** It asks again after 1 second, then twice as long each time up to a minute, without an end. Its stderr says `waits for the machine to answer <request>`. The Attempt holds its Slot and its Account |
| `fetch` is refused, or the change cannot be stored here | Six tries in all, about half a minute. Then the Attempt fails |
| The Host stops, or the Work is cancelled | It sends `stop` and waits at most 25 seconds. A stopping Host exits after 10, so an end that nobody proved is not recorded and the next Host asks again. After a cancel it [settles the Attempt](../../work/README.md#cancelling) first |
| The next Host settles | It sends `stop` and takes what `fetch` gives, at the address the entry has now and, when that gives no end, at that in the file. Where the machine holds nothing, or without the file, the [settlement here](after-a-restart.md) decides |

A `start` has a minute, and the time to send its bundle at 256 kB a second. **Where the link needs longer it never arrives whole, and the Attempt [asks without an end](other-machines.md#when-a-machine-never-comes-back).**

## Which machine answers

An address can come to lead to another machine. So every request about an Attempt names the `id`, and the program of any other machine refuses it before it does anything. For the Host that is silence, as is any answer that is not of the right program. Login nodes that share a home have an `id` each.

`start` holds the token, so it is sent again only after the right machine has answered a `status`. Only when the address changes between those two calls does the token reach another machine, whose program drops it.

## What is sent

- `sandbox`, `model` and `timeoutMinutes` of the row; `ref`, `tokenRef`, `models` and `sessionDays` of the Account; the optional fields of the entry. No path of the row or the Account. The repository is named by a digest.
- The base and the commit the Attempt goes on from, with their history and no branch.
- The texts of the Task, the Memory and the evidence, as they are.

**The token** is in `start` alone. It goes to the runner through a pipe and to the CLI in its environment; the program writes it to no file and no command line. One of fewer than 20 characters is refused.

Where the CLI printed the token, the result has `[token]`. **Not found are**: a token in pieces or in another encoding, such as Base64; its start, when the CLI ended by itself while it wrote it; one that the Worker wrote into its change or another file, or that the CLI keeps in its session file; one in the name of a file that the settlement of a `stop` reports.

## What an answer holds

- The last 8 MiB of the log and of the prompt, under a line that says what was cut.
- A result with more than 8 MiB besides these, or a change whose bundle is over 32 MiB, fails the Attempt. Such a change stays there.
- A provider's block that is seen there comes back as a sign-out: the answer has no field for it.

## When a `start` is refused

The reason names what is missing there, or what the row refuses. `<directory> is there already: an earlier Attempt with this ID left it` means a directory under the `root` there of which nothing is kept in `~/.system-workers`. No later request touches it: remove it there.

## What stays there

In `~/.system-workers`, mode 0700:

| Path | Holds | Until |
| --- | --- | --- |
| `id` | A random name. The `id` of the machine is a digest of it and `/etc/machine-id`, without which `hello` is refused | It stays |
| `attempts/<Attempt ID>` | The request without the token, and the result | `remove`, or a `hello` 7 days after its limit |
| `tmp/<Attempt ID>` | Temporary files of the runner | The same |
| `stopped/<Attempt ID>` | An empty file for each stop | At least a day |
| `locks/<Attempt ID>` | An empty file. One call at a time starts, stops or removes an Attempt; another waits up to 60 seconds | At least 7 days |
| `repositories/<digest>.git` | The commits that were sent, and the changes. **They grow**; delete them while no Attempt is kept | You delete them |
| `accounts/<ref>` | The CLI's directory of an Account | It stays |

The worktree is under the `root` of the entry, by default `/tmp/system-attempts`. The Worker's tools, and its commands with `sandbox` on, are refused `attempts`, `tmp` and `accounts`. They can read `repositories`.

## Known limits

- A Host that is told to stop and goes on living, as one in a test can, records an unproven end after 25 seconds.
- The mark of a process there is the Attempt ID itself. A stop on the Host's own machine would also end what the Host marked with it.
- Two Attempts there that add or remove worktrees of one repository at the same moment do not [take turns](../../git/README.md#calls-that-read-every-registration): one can fail with `could not prepare the worktree`.
- When the ref of a change could not be written and its runner ended before the result was kept, `refs/system/artifacts/<commit>` stays there after the `remove`.
- When no ref of the Host's repository reaches the base any more, git can refuse the bundle of the change. Git 2.55 took it as long as the commit was there; no earlier one was tried.
