---
summary: How a Muse turn runs, which reply is the answer, how long it waits, where the login is kept
covers: [packages/website/src/providers/muse/index.ts]
related: ["[[docs/operations/add-an-account]]", "[[packages/website/docs/failures]]"]
---
# Muse

Part of [website](../README.md). The row reaches [muse.ai](https://muse.ai/), a personal agent, through the command [muse-cli](https://github.com/nikships/muse-cli). [Install it](../../../docs/operations/add-an-account.md#a-muse-account).

**Muse acts on the apps that the Account has connected. An Account for System has none.**

1. The turn makes a [private home](#the-private-home) with the login.
2. It opens a side chat. No other chat is read or touched.
3. It sends the text once, then reads the side chat until the answer has settled.
4. It deletes the side chat, whatever the end, and removes the home. After a cancel the chat may stay; the log says so.

Each command runs in a [process namespace](../../runtime/docs/process-namespace.md) that ends with the turn or the Host. It gets only `HOME`, `PATH`, `LANG`, `MUSE_*` and `SYSTEM_ATTEMPT` of the environment.

## Which reply is the answer

The first reply may only announce the work, so the answer is the last finished one. In a step that asks for [a report](failures.md#when-an-answer-is-no-report) it is the last with a quotation line, else the last that is a report. In any other step a last one with the form of no report does not replace a reply of more than 300 characters.

## How long it waits

- **Settled:** no new event for `settleSeconds`, and no reply still being written.
- **The end of the wait:** `waitSeconds` after the send, or 15 seconds before the time limit of the Attempt, whichever is first. A finished reply is then the answer; one still being written is `overloaded`.
- **While no reply is a report** in a step that asks for one, it reads on until one comes, 5 minutes pass in quiet, or the wait ends. Then the Attempt is `overloaded`.

A read that fails as `overloaded` or prints no JSON is made again; the send never is.

## The private home

`system-muse-*` in the [Host home](../../host/docs/host-home.md), readable by the Host's user alone, holds the login. The turn removes it, the login first. What cannot be removed is named on the Host's stderr.

A [check of a login](../../ui/docs/store-a-login.md) on the dashboard, which runs `muse-cli status`, makes one too.

After a killed Host, the next one ends the Attempt's processes, then removes its homes in the Host home and in its temporary directory (`TMPDIR`, else `/tmp`), where older releases make them. **Remove by hand** a home in a temporary directory that this Host does not use, and one in the Host home when an older release settled the Attempt.

## The text is not on a command line

Every user of a machine can read command lines, and `muse-cli` takes the text only as an argument. So the row runs its script through a launcher that reads the text from stdin. The `command` must therefore be a readable, executable Python script whose first line names the interpreter, such as `#!/usr/bin/env python3`. A shell wrapper or a compiled program fails as `overloaded` before anything is started.

## The longest text

A text over 64,511 bytes is `too-long` before anything is started. All but printable ASCII counts escaped, as in JSON: `é` takes 6, a quote, a backslash or a newline 2.
