---
summary: How sessions on other machines are allowed to submit Works, and what they may not do
covers: [packages/host/src/machines.ts]
related: ["[[packages/mcp/README]]", "[[packages/api/README]]", "[[docs/operations/mcp-over-tailnet]]"]
---
# Other machines

Part of [host](../README.md). Code: `src/machines.ts`. Two rows say from which other machines a session may submit Works:

| Way | Set it in | Steps |
| --- | --- | --- |
| A token, over the tailnet | A `submit` entry of the [row `mcp`](../../mcp/docs/serve-devices.md), until the end of its last day | [MCP over the tailnet](../../../docs/operations/mcp-over-tailnet.md) |
| An SSH key, for a Host without Tailscale: [`system mcp --submit <machine>`](../../mcp/docs/connect-a-client.md#modes) | The row `machines` | [Submit from another device](../../../docs/operations/connect-with-an-ssh-key.md#before-a-key-that-submits) |

The Host sees the name and not the way it came. **So an SSH key with the name of an `mcp` entry is let in too.**

## The row `machines`

| Field | Default | Meaning |
| --- | --- | --- |
| `names` | `[]` | The names, each of lower-case letters, digits and single hyphens, at most 40 characters |
| `works` | `3` | The most Works of one machine that have not ended, a whole number of at least 1 |

`works` of an `mcp` entry takes its place for that device. For a name that `names` lists too, the smaller of the two holds.

## When the settings hold

Both rows are read from the settings file at each request that [names a machine](../../api/docs/call-an-operation.md#a-session-on-another-machine), so an edit holds from the next request on, also over an open connection.

- Every machine is refused while the file cannot be read, while the config of either row does not fit, and while `machines` has `disabled: true`. `settings.reason` says what does not fit.
- The entries of an `mcp` row with `disabled: true` allow nothing.
- A config that does not fit stops a boot.
- A request without a name is not limited: whoever reaches the socket is the Host's own user.

## What a machine may not submit

A Workflow with a program step that gets a checkout, which is a worker step without `instructions` that reads or changes a repository: that step runs commands of the repository outside every sandbox. Of the bundled Workflows this is `engineering`, for the [commands of its case](../../verification/docs/engineering.md). Submit it on the Host's own machine.
