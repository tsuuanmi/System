---
summary: What a website is sent for one step, what is recorded of it, and what a turn cannot do
covers: [packages/website/src/row.ts, packages/website/src/prompt.ts, packages/website/src/transport.ts]
related: ["[[packages/website/docs/failures]]", "[[packages/work/README]]"]
---
# Run a turn

Part of [website](../README.md). Code: `src/row.ts`, `src/prompt.ts`, `src/transport.ts`.

1. **Accept.** Only a step that produces a text and has no `base`.
2. **Prompt.** The [content every text step has](../../work/src/step-text.ts): the step and its instructions, Memory, Task, earlier texts and evidence. A request for Markdown follows. It holds no working directory, command rules or structured result.
3. **Turn.** Once, in a new conversation, in the way of [the provider](../README.md#find-what-you-need).
4. **Answer.** Returned as the website gave it, but for redaction and for citation markers, which become addresses in parentheses. A marker without an address is dropped. The answer is not parsed.

## What is recorded

| Field | Holds |
| --- | --- |
| `prompt` | What was sent |
| `model` | The mode or model the website reports, else the requested mode |
| `summary` | The conversation ID |
| `log` | The requested mode, the reported one, the conversation ID and the stream as received, a partial answer too. The Host [keeps its start and its end](../../work/README.md#repairs-and-publication-safety) |
| `usage` | Only `durationMs`, from the start of the Attempt to its end, so that modes can be compared |

There is no `quota()`: the only Quota reading is the one a [DeepSeek limit](deepseek.md#limits) names.

## Time and cancelling

- A request waits for a silent website until `timeoutMinutes`; nothing ends it sooner for silence. Calls outside a turn have their own limits: 20 seconds to ask for an email, 10 to delete a DeepSeek or Kimi chat.
- An answer may have up to 128 KiB of headers, without a flag of Node.
- A cancel or the time limit stops the request or Muse's command and ends the Attempt as `cancelled` or `failed`. It does not prove that the website stopped writing.

## After a restart

- There is no reattach. A step cut by a restart of the Host is sent again in a new conversation. The operator chose temporary chats over reattaching (2026-12-20).
- `settle()` ends the `ssh` of a [turn on another machine](other-machine.md), also when the Account no longer names one. That of [Muse](muse.md#the-private-home) ends its command and removes its home. The `ssh` of an email question belongs to no Attempt, so nothing settles it.
- DeepSeek and Kimi have no temporary chat: a turn cut before the deletion leaves its chat on the Account.

## Limits

- No Deep Research of a provider, attachment, browser, WebChannel, quota query or recovery of a remote job.
- The protocols are private. A change of a website or an expired login can stop any Worker, and no scheduled probe tells.
- The HTTP and TLS fingerprint of Node is not a browser's. What that does is not verified.
