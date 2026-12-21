---
name: schedule-questions
description: Use before adding, changing or retiring a Schedule or a Question, and before changing a cadence. Guides a Coordinator in writing briefs, choosing timing and knowing when a Question has done its job.
---

# Schedules and Questions

## Give the Topic a purpose

Name what this Topic watches or which decision it serves. Plan one Schedule and
one Round for it. Keep a watch Topic open while System depends on what it watches;
close a decision Topic when its decision is taken. Follow
[research on a Round](../../../docs/operations/work-and-clients.md#follow-research-on-a-round)
for the mechanics of connecting them.

## Write a research Question

Use the [research fields](../../../docs/operations/work-and-clients.md#ask-for-research)
to write a brief that can stand alone:

- `title`: ask the question in one line.
- `goal`: name the primary sources, projects or tools to open. Avoid a category
  such as “open-source clients”: two runs can find different small projects and
  disagree because they investigated different things.
- `context`: start with “This brief is complete: you have no access to any file
  of the asker beyond the public pages named here.” Then explain what System
  does today in the part the Question concerns. Write for a website Worker that
  sees only the brief, without relying on files or earlier conversations.
- `constraints`: include “Cite only pages you opened during this run, each with
  its address and a word-for-word quotation.” Set a 700-word limit. For a commit,
  require “its own page with its full hash, never an address that names a branch”.
  A moving address can make the same passage pass a check one day and fail the next.
- `decides`: name the change in System that the answer could cause.
- `evidence`: say what counts and what does not. A forum post does not establish
  a changelog fact; require the changelog itself.

## Write a brainstorm Question

Ask for one proposal in at most 400 words and include “No new component”. When
choosing among candidates, list them so every answer considers the same choice.
Include the Host's figures and their date, obtained through the
[Work report](../../../docs/operations/work-and-clients.md#read-the-report).
Refresh the figures every time the Question is reused: ten answers can otherwise
rest on figures already two days old.

## Try, order and retire Questions

Use `NN-slug.yml` names to make the intended sequence visible; choose the numbers
using the [rotation rules](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator).
Try each new Question once by hand before admitting it to a Schedule, using the
[hand trial command and Round precautions](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator).
Read the answer: does it address the decision, cite the named sources and expose
anything that would change System? Tighten the brief before repeating it.

Retire a Question when two or three answers agree, or as soon as its decision is
taken. Move it into `schedules/<name>/retired/` within the Project so it stays at
hand; use the [Question discovery and empty-directory rules](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)
when changing the set. Write the replacement before moving the last active file.
If the Topic is finished, retire its Schedule too rather than leaving no Questions.

## Choose and review the cadence

Choose the intended local firing times using the
[calendar rules](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator).
Check the expression first:

```sh
systemd-analyze calendar '<expression>'
```

Start research Topics every three hours, offset by an hour so two do not fire
together. Start brainstorm every six hours (`*-*-* 0/6:30:00`): an hourly
brainstorm repeated itself. Change the cadence when the answers show a need,
not merely because more runs are available.

After editing, use the [live apply and status guidance, including refusal reasons](../../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)
to check the new `nextAt`, the same `pid`, empty `settings.pendingRestart` and no
`settings.reason`. Resolve a refusal before treating the edit as applied.

## Record the change

Commit every settings or Question change in the Host home's repository, following
[Keep the Host home under version control](../../../docs/operations/setup.md#keep-the-host-home-under-version-control).
Record why the brief, cadence or retirement changed so the next Coordinator can
understand the choice.
