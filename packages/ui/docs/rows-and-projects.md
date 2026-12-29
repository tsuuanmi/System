---
summary: How a row of the dashboard names a thing, and how one Project is shown alone
covers: [packages/ui/src/page/script/names.js, packages/ui/src/page/script/projects.js]
related: ["[[packages/ui/docs/what-it-shows]]"]
---
# Rows and Projects

Part of [ui](../README.md).

## Projects

The head of every page names the Projects, each with a dot in its own pale colour; a topic of Research or a product of Operations that is open on a phone names only its own. The dot of a row has the colour of its Project. The colours follow the order of the names and begin again after the eighth.

A press on a name shows only that Project on Home, Research, Tasks and Operations; a second press shows all again. The choice stays from page to page until the page is loaded anew, and the address `#project-<name>` makes it too. The Accounts, their quota and the parts of System on Home belong to no Project and stay, but for the faults that System found in itself.

## Short names

On the page Tasks a row of a task shows its whole name, which only the room of the row cuts. A task among the stalled ones or the faults on Home, a question, a Work, a pull request and a topic have a short name in their row; the questions and answers of an open topic show the whole text over two lines at most. The whole text stands in the title of the row, seen under the pointer, and where the row opens. The name is, in this order:

1. The text without its marks of Markdown. The address of a pull request reads "PR 12", "May PR 12 be merged?" reads "Merge PR 12", and "Sign in to X again?" reads "Sign in to X".
2. Its first sentence, without a leading mark of a commit such as `feat(ui): `.
3. When that has over 48 characters, what stands before the first ": ", "; ", " (", " – " or ", " with three words or more before it. One or two words before a ": " are left out instead.
4. When it is still longer, its whole words within 48 characters, and "…".

Things of one list whose short names are the same show their first sentence whole. A title that leaves no name, as ".", is shown as it is written, also as a whole name.

In a title, a question, a reason or an answer that is opened, "a Work" stands for the ID of one. In a path or a command the ID stays.
