---
summary: What refuses a publication, and what it cannot find
covers: [packages/work/src/publish.ts, packages/work/src/results.ts]
---
# Publish

**The Task is posted as you wrote it**, so it must be fit to publish.

## What refuses it

Before anything is pushed or posted, the Host asks every Worker for its current login values (`secrets()`) and looks for each in:

- every commit that the push would send: its added lines, the names of added and renamed files, its author, committer and message;
- the title, each requirement, and the whole body before it is cut;
- the whole text of a review, and the comment before every update.

A match refuses the whole publication, and nothing is masked. The reason names the place and the `ref` of the Worker, never the value. **Replace that credential**, then publish again. Only a value in a review leaves the comment to be written, without its findings. A change over 32 MiB, or one that git cannot show, is refused too.

**What it cannot find:**

- a value shorter than 20 characters, or one that a Worker could not read;
- the operator's own Claude Code login, and that of an Account taken out of the settings before the Host last started;
- a value in another form than its own characters in UTF-8: encoded, escaped, compressed, encrypted, hashed, or split by other characters or over two files;
- a secret that is no login of a Worker;
- what stands only in removed lines or in a submodule;
- what stands in stored logs and Artifacts.

## An answer as a file

The answer of an `investigate` Work whose workspace [names a folder for results](../../../docs/operations/add-a-project.md#get-the-answers-as-files) is put there as it was written. It is refused, and nothing is written, when:

- the answer or the title of the Task holds a login value, by [the same search](#what-refuses-it);
- the folder is missing, is no folder, cannot be written, or leads into the Host home;
- the name is taken, and the one with the ID of the Work too;
- the file system has no hard links. The Host writes the text under a hidden name, `.system-<work>.part`, and links it to its own name, so that a file is there whole or not at all.

**A kill during a try can leave the hidden name.** What takes it away depends on the record of the Work:

- no try is recorded, or one that put the file there: the next start of the Host;
- only failed tries are recorded, as when the Host was killed during a later `system work publish`: no start does. Run `system work publish --work <id>` again: it removes the name once it finds or writes the file.
