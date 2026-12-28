---
summary: Ask a machine that holds private data a question without moving the data to System, and bring research notes to that machine
related: ["[[docs/operations/mcp-over-tailnet]]", "[[docs/operations/research-notes]]", "[[docs/operations/coordinator-notes]]"]
---
# Ask a machine that holds private data

**Private text goes into no Work**, because the Host keeps the Task, the logs and the result. A question travels as an item of a Project's [work list](coordinator-notes.md#the-list-of-the-work), Claude answers it where the data is, and a person decides what goes back.

Do not use [Add another machine](add-a-machine.md) for this: it sends the Host's code to the other machine and brings prompts and logs back to the Host.

## Before

- The machine with the data has a [token of mode `submit`](mcp-over-tailnet.md) of its own; a [submit key](connect-with-an-ssh-key.md#before-a-key-that-submits) only where the Host's machine has no Tailscale. It always opens the connection: the Host's machine holds no key to the account of the data's owner.
- The Project [has its `TODO.yml`](change-the-work-list.md).
- **Where the Host's machine can log in to another account there** (as after [Add another machine](add-a-machine.md#2-make-the-account)), the owner first closes their home with `chmod 700 ~`. `ls <owner's home>` from that account must say `Permission denied`. Data outside their home: close and check its directory the same way. On a Mac a `+` after the mode in `ls -ld ~` marks an access list, which `ls -led ~` shows; the entry `group:everyone deny delete` opens nothing.

## Ask and answer

1. **Coordinator**, on the Host's machine: add the question as an item (`todo add`), worded so that it gives nothing private away. The whole question is in the title, since `todo_list` gives another device no note: at most 120 bytes of UTF-8, beyond which it [arrives cut](../../packages/api/docs/status.md#the-work-list), and no email address, which is taken out. **This does not hide the note**: `todo_change`, which a device that submits may call, answers with the whole item. Keep nothing in a note that the device may not read.
2. On the machine with the data, a person or a small program reads the items with `todo_list` and skips each whose `state` is `done`. The list comes [in pages](../../packages/api/docs/call-an-operation.md#lists-in-pages): while an answer has `next`, pass it as `after`.
3. Claude answers inside the data's directory, with the question on standard input:

   ```sh
   cd <directory of the data>
   claude -p --restricted --strict-mcp-config --tools Read,Grep,Glob < <file with the question>
   ```

   By `claude --help`, `--restricted` ignores the settings files of the user and the project and keeps the file tools inside the working directory. The session has no shell, no network tool and no tool of System. On a Mac over SSH it can say `Not logged in`: [unlock the Keychain](device-faults.md#the-client-stops).
4. **The person reads the answer**, and only then writes it into the item's note with `todo_change`, with `done`. A program can first refuse an answer that repeats a run of words, a file name or a code from the files. It does not see a paraphrase, so the person still reads it.

It worked when the item is `done` and its note holds the accepted answer.

**Never leave that machine:** the files, their names, quotations from them and the log of the session of step 3.

Two limits:

- What Claude reads goes to its provider, as in any Claude Code session.
- A token of mode `submit` can also start research on outside websites, so the session that reads the data gets no tool of System.

## Bring notes to that machine

The [notes made from research results](research-notes.md) can go into a folder there. **Operator:** allow this by itself, and name the one folder: permission to read the private data is not permission to write into it.

- **It fetches; nothing is pushed.** A job there (launchd on a Mac), every few minutes, opens the connection with that machine's own token. It finds the Works of the notes by title with `work_list`, takes the `result` from `work_show` and reads it with `artifact_read`. A token of either mode may call all three.
- **It checks again.** What it reads is the Worker's answer, not the file that the Host's machine checked. It refuses a text with embeds, HTML, code or an address that is not in the sources.
- **A plain program writes, not a model.** The Claude of step 3 still gets no tool that writes.
- **One folder, and only its own notes**, between two marker lines. A note that the person edited, renamed, moved or deleted is left as they made it.
- **Nothing goes back:** nothing read from the private data, not even the name of a file.

To stop it, turn off the job there; the notes stay.

## Tried

With a submit key, not with a token, from a Linux machine and a Mac (2026-12-26):

- With a made-up directory, an ordinary question was answered into its item, one that asked for a secret was declined, and the secret was not found in the Host home. Claude could not read a file beside the directory.
- Of one real question about a real private directory, only the text the person accepted reached the item.
- A request sent again after a cut connection made one Work. A name taken out of `machines` was refused at the next call, also over an open connection.
- Notes reached a made-up folder: on a Mac under launchd from a stand-in for the Host's machine, on Linux through a real key.

Not tried: notes into a real folder of private data.
