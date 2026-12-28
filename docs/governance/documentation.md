---
summary: How a document of this repository is written, where it goes, and what the machine checks
covers: [scripts/docs.py]
---
# Write documents

The documents are the high-level view of the code. An agent or a person reads the README of a
package, knows how it works, and then opens the right file. So say first what a thing does and how
it works, then what must stay true, then where it is. Detail that a reader gets faster from the code
or from a test stays there.

## Where it goes

| It is | Its home |
| --- | --- |
| What a package does, promises and can be set to | `packages/<name>/README.md`, and `packages/<name>/docs/` when that is not enough |
| What a person or Coordinator does on a machine, across packages | [`docs/operations/`](../operations/README.md) |
| Purpose, scope and what counts as done | `docs/requirements/` |
| How the packages fit together | `docs/architecture/` |
| A lasting choice and why | The [decision record](../decisions/README.md) of its area |
| What was found out, with sources | [`docs/research/`](../research/README.md) |
| The meaning of a term | [GLOSSARY.md](../../GLOSSARY.md) |
| The steps an agent follows | A skill in `.agents/skills`, which links here and repeats nothing |
| A small detail that a test holds | The test, or a comment beside the code |
| Something true of one machine or project | The [project's notes](../operations/coordinator-notes.md), never this repository |

One fact has one home; elsewhere there is a link. Source and tests are what is real: where a
document says otherwise, correct one of them. Research and proposals are not requirements. A page
that is retired is deleted: Git keeps it, and its facts that still hold move to their home first.

## The README of a package

At most 1,000 words, with these sections in this order. What a package has no need of is left out.

| Section | It tells | |
| --- | --- | --- |
| Name and 1 to 3 sentences | What the package does | always |
| `How it works` | The way through it from start to end, in at most 7 steps or one diagram | always |
| `Contract` | What must still be true after a change, in at most 7 lines | always |
| `Find what you need` | A task, and the page for it | with a `docs` directory |
| `Settings` | What can be set, and its default | when there are any |
| `Code` | Which file holds what, and which test holds it | always |
| `Connected` | Who calls it, and the decisions behind it | always |

A page in `packages/<name>/docs/` answers one question, is named for the task (`run-a-check.md`) and
has at most 1,500 words, as has every page under `docs/`. Three names mean the same in every package:
`settings.md`, `failures.md`, `after-a-restart.md`. Decisions and research keep their whole
reasoning, and [Work and clients](../operations/work-and-clients.md) holds the merge rule that the
gate reads by its headings: they have no limit. [`verification`](../../packages/verification/README.md)
is the example.

## The fields of a page

```yaml
---
summary: What happens during one Check, and why it stopped
covers: [packages/verification/src/checks.ts]
related: ["[[packages/work/README]]"]
---
```

- `summary`: the question the page answers, in one line. `git grep '^summary:' -- '*.md'` is the map of all pages.
- `covers`: the source files the page describes. The README names those that no other page does. Name
  files, not a whole directory, so that a change asks for the right page.
- `related`: pages beside it, by their path from the root without `.md`. Obsidian reads them as links.
- A decision or research record also has `id`, `status` and `date`.

In the text a link is Markdown, `[work](../work/README.md)`: GitHub shows `[[...]]` as plain text.

## Write short

- The answer first, then what it depends on. One idea a sentence, one topic a paragraph, at most 120 words.
- A table for a choice, numbered steps for an order, a [Mermaid](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams)
  diagram for a flow. Not a paragraph that lists cases.
- Describe System as it is: no history of the change, and no plan told as a feature.
- Say a limit or a danger where the reader meets it, and what to do.

## Check a change

```sh
python3 scripts/docs.py trace packages/verification/src/checks.ts   # before: which pages describe this file
python3 scripts/docs.py check                                       # after: the format, the links, the names
python3 scripts/docs.py impact origin/dev                           # after the commit: which pages to read again
```

`check` refuses a page without a `summary` or without a link from its README, a broken link or
heading, a source file that no page covers, a file or setting that a README names and the code no
longer has, sections out of order, and a page over its length. `pnpm check` runs it. `impact` runs in
CI on every pull request. When a page it names is still true, say why in a commit:

```text
Docs-Unchanged: packages/verification/docs/run-a-check.md — the change renames a private function
```

The line stands by itself and gives its reason on the same line. A Worker of a Work, whose commit the Host
writes, puts it in the `reason` of its report, which the pull request shows; `impact` reads that text too.

The machine sees that a page was asked about, not that it is right. That is for the reviewer: is
each sentence true of the code, is the reason of a waiver real, and is the fact told in one place only.

## Decisions by functional area

A record covers one area, not one change. When a decision changes, amend its record in place: the
text states the current decision, `date` is the day, and `## Changes` gets one line with what changed
and why. Open a new record only for an area that has none.
