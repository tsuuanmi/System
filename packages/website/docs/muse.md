---
summary: What a Muse Account may have connected, where its login is kept, and what the row needs
covers: [packages/website/src/providers/muse/index.ts]
related: ["[[docs/operations/add-an-account]]"]
---
# Muse

Part of [website](../README.md). The row reaches [muse.ai](https://muse.ai/), a personal agent, through the command [muse-cli](https://github.com/nikships/muse-cli). [Install it](../../../docs/operations/add-an-account.md#a-muse-account).

**Muse acts on the apps that the Account has connected. An Account for System has none.**

A turn cut before its side chat was deleted can leave that chat on the Account.

## The private home

`system-muse-*` in the [Host home](../../host/docs/host-home.md), readable by the Host's user alone, holds the login.

After a killed Host, the next one ends the Attempt's processes, then removes its homes in the Host home and in its temporary directory (`TMPDIR`, else `/tmp`), where older releases make them. **Remove by hand** a home in a temporary directory that this Host does not use, and one in the Host home when an older release settled the Attempt.

## The text is not on a command line

Every user of a machine can read command lines, and `muse-cli` takes the text only as an argument. So the row runs its script through a launcher that reads the text from stdin. The `command` must therefore be a readable, executable Python script whose first line names the interpreter, such as `#!/usr/bin/env python3`. A shell wrapper or a compiled program fails as `overloaded` before anything is started.

## The longest text

A text over 64,511 bytes is `too-long` before anything is started. All but printable ASCII counts escaped, as in JSON: `é` takes 6, a quote, a backslash or a newline 2.
