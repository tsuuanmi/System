---
summary: How a document of this repository is written, where it goes, and what the machine checks
covers: [scripts/docs.py]
---
# Write documents

The documents are the high-level view of the code. A reader starts at the README of a package and then opens the right file. Say first what a thing does, then what must stay true, then where it is.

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

## The format

`python3 scripts/docs.py check` holds it and names each fault: the sections of a package's README and their order, the fields of a page, its length and its links. A page answers one question, its `summary`, and is named for the task; `settings.md`, `failures.md` and `after-a-restart.md` mean the same in every package. `covers` names the source files it describes.

## Write short

- The answer first, then what it depends on. One idea a sentence, at most 120 words a paragraph.
- A table for a choice, numbered steps for an order, a [Mermaid](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams) diagram for a flow.
- Describe System as it is: no history, no dates, no plan told as a feature.
- Say a limit or a danger where the reader meets it, and what to do.
- When a page is full, shorten it.

## Write for any setup

System works with any Provider, model, client, machine and project. So a general text says Worker, Account, Provider, Coordinator, client, Host and Project. It names a product, a model or an operating system only where the sentence is true of that one alone, and then on its page or in a table row. No page names a person, their machine or another project.

## A lasting choice

A choice that is hard to undo stands on the page of its subject in `docs/architecture/` or `docs/requirements/`: what holds, and why, in a sentence or two. A changed choice changes the text there; Git and the pull request keep what it was. The choices in these two folders are the Operator's, and change only on their answer.

## Check a change

The [commands and the waiver](../../.agents/skills/docs/SKILL.md#3-check). Whether each sentence is true, the reason of a waiver is real and the fact is told once is for the reviewer.
