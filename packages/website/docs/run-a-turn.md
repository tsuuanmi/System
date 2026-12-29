---
summary: What a website is sent for one step, what is recorded of it, and what a turn cannot do
covers: [packages/website/src/prompt.ts, packages/website/src/transport.ts]
related: ["[[packages/website/docs/failures]]", "[[packages/work/README]]"]
---
# Run a turn

Part of [website](../README.md).

- **Prompt.** The [content every text step has](../../work/src/step-text.ts): instructions, Memory, Task, earlier texts and evidence, then a request for Markdown.
- **Answer.** Returned as the website gave it, but for redaction and for citation markers, which become addresses in parentheses.

## What is recorded

| Field | Holds |
| --- | --- |
| `prompt` | What was sent |
| `model` | The mode or model the website reports, else the requested mode |
| `summary` | The conversation ID |
| `log` | The modes, the conversation ID and the stream, a partial answer too. The Host [keeps its start and end](../../work/docs/run-an-attempt.md) |
| `usage` | Only `durationMs`, the length of the Attempt |

## Cancel and restart

- Nothing but a cancel or `timeoutMinutes` ends the wait for a silent website. Either stops the request; it does not prove that the website stopped writing.
- A step cut by a restart of the Host is sent again in a new conversation: there is no reattach.
- A turn cut before its chat was deleted leaves that chat on the Account.

## Limits

- No Deep Research of a provider, attachment, browser or recovery of a remote job.
- The protocols are private. A change of a website or an expired login can stop any Worker, and no scheduled probe tells.
