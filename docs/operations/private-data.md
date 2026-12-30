---
summary: Ask a machine that holds private data a question without moving the data, and bring research notes to it
related: ["[[docs/operations/research-notes]]"]
---
# Ask a machine that holds private data

**Private text goes into no Work**, because the Host keeps the Task, the logs and the result. A question travels as an item of a Project's [work list](list-of-the-work.md#change-the-list), a session answers it where the data is, and a person decides what goes back. Do not [add the machine to the Host](add-a-machine.md) for this: that brings prompts and logs back.

## Before

- The machine with the data has its own [token of mode `submit`](mcp-over-tailnet.md) and always opens the connection: the Host's machine holds no key to the account of the data's owner.
- **Where the Host's machine can log in to another account there**, the owner first closes their home with `chmod 700 ~`, and each directory of data outside it. `ls <directory>` from that account must say `Permission denied`.

## Ask and answer

1. **Coordinator:** add the question as an item (`todo add`), worded so that it gives nothing private away. All of it is in the title, which [arrives cut](../../packages/api/docs/status.md#the-work-list) after 120 bytes and without email addresses. `todo_list` shows a device no note, but **`todo_history` gives every note an item ever had, also to a device that only reads**, and `todo_change` answers with the whole item: keep nothing in a note that the device may not read.
2. The machine with the data reads the open items with `todo_list`, [page by page](../../packages/api/docs/call-an-operation.md#lists-in-pages).
3. A session answers inside the data's directory, with tools that read files there and nothing else: no shell, no network, no tool of System, which could start research on outside websites. With Claude Code:

   ```sh
   cd <directory of the data>
   claude -p --restricted --strict-mcp-config --tools Read,Grep,Glob < <file with the question>
   ```

4. **The person reads the answer**, and only then writes it into the item's note with `todo_change`, with `done`. A program would miss a paraphrase.

**Never leave that machine:** the files, their names, quotations from them and the log of the session. What the session reads does go to the provider of its client.

## Bring notes to that machine

The [notes made from research results](research-notes.md) can go into a folder there. **Operator:** allow this by itself, and name the one folder: permission to read the private data is not permission to write into it. System ships no program for it. Yours:

- **fetches, and nothing is pushed:** a timed job there, with that machine's own token, finds the Works with `work_list`, takes the `result` from `work_show` and reads it with `artifact_read`;
- **checks the text**, a Worker's unchecked answer: it refuses embeds, HTML, code and an address that is not in the sources;
- **is a plain program, not a model**, and writes only its own notes in the one folder. A note that the person edited, renamed, moved or deleted stays as they made it;
- **sends nothing back**, not even the name of a file.
