---
summary: How sessions on other machines are allowed to submit Works, mark research results and use the notes of a Project, and what they may not do
covers: [packages/host/src/machines.ts]
---
# Other machines

| Way | Set it in |
| --- | --- |
| [A token](../../../docs/operations/mcp-over-tailnet.md) | A `submit` entry of the [row `mcp`](../../mcp/docs/serve-devices.md), until the end of its last day |
| [An SSH key](../../../docs/operations/connect-with-an-ssh-key.md#before-a-key-that-submits) | The row `machines` |

The Host sees the name and not the way it came. **So an SSH key with the name of an `mcp` entry is let in too.**

## The row `machines`

| Field | Default | Meaning |
| --- | --- | --- |
| `names` | `[]` | The names: lower-case letters, digits and single hyphens, at most 40 characters |
| `works` | `3` | The most unfinished Works of one machine, at least 1 |

`works` of an `mcp` entry takes its place for that device. For a name in both rows, the smaller holds.

## When the settings hold

Both rows are read at each request that names a machine, also over an open connection.

- Every machine is refused while the settings file cannot be read, while the config of either row does not fit, and while `machines` has `disabled: true`.
- The entries of an `mcp` row with `disabled: true` allow nothing.
- A request without a name is not limited: whoever reaches the socket is the Host's own user.

## What a machine may mark

A research result, with `research.change`, by the rules of the Host's own clients. [Its note](../../research/docs/results.md#the-note) is shown without emails. Deleting raw text with `research.clean` stays on the Host's machine, and so do the [directions of research](../../research/docs/directions.md), which can hold what is private.

## Whose notes a machine gets

With `notes.show` and `notes.add`, those of the Projects that `notes` of its `mcp` entry names, and [what a line of it says](../../../docs/operations/coordinator-notes.md#read-and-add-through-system). The row `machines` gives none. The refusal for another Project does not say whether it exists.

`status` gives a machine under `operator.asked` what the notes of the same Projects ask, and an empty list without one. The Projects are chosen before the list is cut, and nothing there says that others were left out. A `read-only` session and an SSH key without a mode name no machine, so they get what every Project asks.

## What a machine may not submit

A Workflow with a program step that gets a checkout, such as `operations`: that step runs commands of the repository outside every sandbox. Submit it on the Host's own machine.
