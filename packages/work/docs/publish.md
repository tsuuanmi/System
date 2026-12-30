---
summary: What refuses a publication, and what it cannot find
covers: [packages/work/src/publish.ts]
---
# Publish

**The Task is posted as you wrote it**, so it must be fit to publish.

## What refuses it

Before anything is pushed, rendered or posted, the Host asks every Worker for its current login values (`secrets()`) and looks for each in:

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
