---
summary: How a document of this repository is written, where it goes, and what the machine checks
covers: [scripts/docs.py]
---
# Write documents

The documents are the high-level view of the code. A reader starts at the README of a package and then opens the right file. Say first what a thing does and how, then what must stay true, then where it is. Leave out what a reader gets faster from the code or a test.

## Where it goes

| It is | Its home |
| --- | --- |
| What a package does, promises and can be set to | `packages/<name>/README.md`, and `packages/<name>/docs/` when that is not enough |
| What a person or Coordinator does on a machine, across packages | [`docs/operations/`](../operations/README.md) |
| Purpose, scope and what counts as done | `docs/requirements/` |
| How the packages fit together, and [a lasting choice with its reason](#a-lasting-choice) | `docs/architecture/` |
| What was found out, with sources | [`docs/research/`](../research/README.md) |
| The meaning of a term | [GLOSSARY.md](../../GLOSSARY.md) |
| The steps an agent follows | A skill in `.agents/skills`, which links here and repeats nothing |
| Something true of one machine or project | The [project's notes](../operations/coordinator-notes.md), never this repository |

One fact has one home; elsewhere there is a link. Where a document and the code differ, correct one of them. A page that is retired is deleted, once its facts that still hold have moved.

## The README of a package

At most 700 words, with these sections in this order.

| Section | It tells | |
| --- | --- | --- |
| Name and 1 to 3 sentences | What the package does | always |
| `How it works` | The way through it, in at most 7 steps or one diagram | always |
| `Contract` | What must still be true after a change, in at most 7 lines | always |
| `Find what you need` | A task, and the page for it | with a `docs` directory |
| `Settings` | What can be set, and its default | when there are any |
| `Code` | Which file holds what, and which test holds it | always |
| `Connected` | Who calls it, and the choices behind it | always |

A page in `packages/<name>/docs/` or under `docs/` answers one question, is named for the task (`run-a-check.md`) and has at most 900 words. Three names mean the same in every package: `settings.md`, `failures.md`, `after-a-restart.md`. Two have no limit: research, and [Work and clients](../operations/work-and-clients.md), whose headings the gate reads.

## The fields of a page

```yaml
---
summary: What happens during one Check, and why it stopped
covers: [packages/verification/src/checks.ts]
related: ["[[packages/work/README]]"]
---
```

- `summary`: the question the page answers, in one line. `git grep '^summary:' -- '*.md'` is the map of all pages.
- `covers`: the source files the page describes, by name. The README names those that no other page does.
- `related`: pages beside it, by their path from the root without `.md`.
- A research record also has `id`, `status` and `date`.

In the text a link is Markdown, `[work](../work/README.md)`.

## Write short

- The answer first, then what it depends on. One idea a sentence, at most 120 words a paragraph.
- A table for a choice, numbered steps for an order, a [Mermaid](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams) diagram for a flow.
- Describe System as it is: no history, no dates, no plan told as a feature.
- Say a limit or a danger where the reader meets it, and what to do.
- When a page is full, shorten it. Do not raise the limit.

## Write for any setup

System works with any Provider, model, client, machine and project. So a general text says Worker, Account, Provider, Coordinator, client, Host and Project. It names a product, a model or an operating system only where the sentence is true of that one alone, and then on that product's page or in a row of a table. No page names a person, their machine or another project.

## A lasting choice

A choice that is hard to undo stands on the page of its subject in `docs/architecture/` or `docs/requirements/`: what holds, and why, in a sentence or two. A changed choice changes the text there; Git and the pull request keep what it was. A choice of the Operator changes only on their answer.

## Check a change

```sh
python3 scripts/docs.py trace packages/verification/src/checks.ts   # before: which pages describe this file
python3 scripts/docs.py check                                       # after: the format, the links, the names
python3 scripts/docs.py impact origin/dev                           # after the commit: which pages to read again
```

`check` refuses a page without a `summary` or a link from its README, a broken link or heading, a source file that no page covers, a file or setting that the code no longer has, sections out of order, and a page over its length. `pnpm check` runs it. `impact` runs in CI on every pull request. When a page it names is still true, say why in a commit, on one line:

```text
Docs-Unchanged: packages/verification/docs/run-a-check.md — the change renames a private function
```

`impact` reads the body of the pull request too. So a Worker puts the line in the `reason` of its report. A repair does not rewrite the body: for it, the Coordinator adds the line there.

Whether each sentence is true of the code, the reason of a waiver is real and the fact is told once is for the reviewer.
