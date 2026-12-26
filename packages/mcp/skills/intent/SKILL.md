---
name: intent
description: Use when the operator asks for something in their own words and it will become a Task for System - a feature, a fix, a question to research, a direction to follow - before the Task is written, and again to compare the written Task with their words. Also when the operator asks to be questioned about an idea or a plan that is to become a Task ("grill me", "hỏi mình cho rõ"). Looks up what can be looked up, asks only what the operator alone can decide, and gives each criterion a source. Not for a Worker that the Host started, nor for a repair whose review already says what is wrong.
---

# From an intent to a Task

The operator says what they want in a line or two, often from a phone. A Task says it in full to a Worker who never
saw that line. This skill is the way between them, and its test is that **the operator recognises the Task as theirs**.

Paths below that start with `docs/`, `.agents/` or `packages/` are under `~/.system/current/`, the installed release (another
Host home has its own `current`); in System's own repository, use the checkout. The notes named below are in
`projects/<name>/` of the Host home (`docs/operations/coordinator-notes.md`, "Which directory").

## 1. Keep their words

Copy the message as it was said, before you interpret it. Mark in it each wish, each name, number and limit, each "not",
and each means they named ("with a config file", "as a skill"). A means is part of the wish until you show them why
another serves it better.

One message can hold several wishes. Follow each to its own end; a wish that becomes no Task is said, not dropped.

## 2. Look up what can be looked up

Read before you ask, and stop when you can say what exists today in the part they mean:

- their standing answers in `coordinator.md` and `HANDOFF.md`, and the item in `TODO.yml`;
- the project's own words: its glossary, the decisions (ADRs) and the README of the part;
- the code or the document as it is, and earlier Works or research results on the same subject.

Two things found here are questions for step 3, because they can end the wish: it **exists already**, or it **goes against
a decision** (name it and its reason). A word of theirs that **means something else** in this project is only told, in the
reading: say which meaning you take. Where their message does not show which one they mean and the two give different results, it is a question too.

## 3. Sort what is still open

| What is open | What you do |
| --- | --- |
| A fact | Look it up. Never ask for it. |
| A choice that is easy to change later, or that a rule or an earlier answer settles | Choose, and say the choice in the reading below. |
| A choice that only they can make **and** that gives them a different result: what it is for, which of two wishes wins, what they would accept as done, their money or accounts, what cannot be undone | Ask. |

Most small requests leave nothing in the last row: ask nothing and go on.

Ask in **one message, at most three questions**, in their language. Number them. Give each your recommendation and the
reason in a sentence, worded so that "yes" takes it, and one "ok" takes them all. A question that depends on
another's answer waits for it. With more than three, ask first the three that change the result most; the
others wait for those answers. Write the question under `## Asked of the operator` in `HANDOFF.md` in the same turn
(`docs/operations/coordinator-notes.md`, "The notes").

While you wait, read and draft. Submit no Work whose Task an answer could change; other Works go on.

When **they** ask to be questioned, the limit of three falls away: go on in rounds, each holding only questions whose
earlier answers are known, until nothing that would change the result is open or they say it is enough.

## 4. Say your reading back

In their language, short enough for one phone screen:

- what they will have, and what they will **do or see** to know that it is done;
- what you chose for them, each in a few words;
- what is left out.

A Task that [waits](#before-a-task-is-submitted) is not submitted yet, and the reading tells them what it waits for.
Otherwise, if nothing is open, submit right after the reading, without waiting for a yes, so that a wrong reading is
corrected early. A correction after that is a new Task, because the Task of a Work never changes. Write the
correction in `HANDOFF.md` at once, with the Work it holds, so that nobody merges that Work uncorrected. While the first
Work runs, wait for it. If it opens a pull request, repair that Work (skill `system`, "Prove the result"). If it ends
without one, or its pull request is already merged or closed, submit the corrected Task.

## 5. Write the Task

Follow the skill `system`, "What may a Task say?" and "Write the Task" (`packages/mcp/skills/system/SKILL.md`). What they said they will do or see comes first
among the criteria.

**Development.** `goal` is their wish and its reason; `constraints` hold their limits, the decisions found in step 2 that still hold and
what is out of scope.

**Research.** Settle the end first, and ask for it only when neither their words nor the notes say it: a direction ends in something that is put to use, such as a decision, a pipeline or
a workflow, and `decides` names it. `evidence` says what would change their mind, `context` what they already know or
have ruled out. A direction to follow over time is a Schedule, or a Question
in one: ask the operator first for either. `.agents/skills/research/schedules.md` says how to write its Questions,
and each later steer from them changes those. When a result is to be built, begin again at step 1 with their first words,
and name the research Works in the `context` of the development Task.

**Their words in the Task.** A development Task is shown on its pull request, which may be public, and a `research`,
`attest`, `sort` or `brainstorm` Task can go to outside websites. Quote them, with a translation, only where every word may be published; otherwise say it in general terms and
keep the original in the notes, without a secret or company data that may not reach a provider: name it only.

## 6. Compare the Task with their words and the repository

Do this before every submission. Put the message of step 1 beside the Task and go three ways; a Task that did not begin with the operator's words goes only the third. In a Task without criteria, a sentence of its `goal`, `decides` or `evidence` stands for one.

1. **From their words to the Task.** Each mark of step 1 has a criterion, a constraint or a line in the reading that says
   it is left out. Names, numbers and "not" are still exact: "only by editing the config" has not become "easier to
   configure".
2. **From the Task to their words.** Each criterion comes from their words, from a rule of the repository you can name,
   or from you. Those from you guard the wish; one that widens it goes, or is told to them in the reading.
3. **From the Task to the repository.** Check each statement about what the program does as `docs/operations/work-and-clients.md`,
   "Write a Task", says. Look at whose rights and which files each command in the Task uses, then run it, or say there that
   it was not run. No constraint keeps the Worker from a file that a criterion needs, or in which the change makes a fact untrue.
   What the Worker needs and cannot reach by itself, such as the ID or the result of an earlier Work, stands in the `context`.

Change the Task until each way holds. If you cannot write a criterion they would recognise, something is still open: back to
step 3.

## Before a Task is submitted

Two pull requests that change the same file conflict. This holds in every project, for every Task that changes a
repository, also one that did not begin with the operator's words, such as a repair or a Task from a review's finding. So does the third way of [step 6](#6-compare-the-task-with-their-words-and-the-repository).

Name the files the Task will likely change, with their tests, READMEs and documents. Compare them with each change that
is to be merged:

- an open pull request (`gh pr diff <number> --name-only`);
- a running Work (`work_list`; `work_show` names the Task's Artifact, and `artifact_read` reads it);
- a finished change not merged yet, also one that is only a branch (`git diff --name-only <integration branch>...<branch>`);
- each other Task about to be submitted (its text).

Not counted are a pull request that is only read or is parked, the draft of a group run, any other change that is not
going to be merged, and the one this Task replaces.

No file in common: they may run in parallel. A file in common: join the two into one Task when neither is submitted and
they are one whole; otherwise submit the second after the first is merged or closed, or no longer counts, and say in the
`waiting` field of its item in `TODO.yml` what it waits for.

A Task that repairs or goes on with a change, a pull request or a branch, never waits under this rule, and no Task
waits for one that cannot be merged before this Task's change is. A fix for an integration branch whose Check fails,
for a Host that stops or loses Works, or for a security fault never waits either.

When a shared file is found after both were submitted, both Works go on. The one merged second is checked together with
the first before its merge.

## 7. Keep what was settled

| What | Where |
| --- | --- |
| Their answer to a question | As `docs/operations/work-and-clients.md`, "Record an operator's answer", says |
| A preference that holds beyond this Task | `coordinator.md`, so that nobody asks it again |
| A new or sharper term; a choice that is hard to undo and would surprise a later reader | The project's glossary; an ADR. Both change the repository, so put them in a development Task |

When the result is there, report it in the terms of your reading: what they can now do or see, then what differs from what
they asked. Criterion IDs are for the Worker. If they have to explain the wish again, write in `HANDOFF.md` what this skill
missed; the second time the same thing is missed, the skill is changed by a pull request to System's repository, never in the
installed copy.

## Example

> "Let me turn the nightly export off from the config, I don't want to restart the server for that."

Looked up: the export is a job of the server; the config is read once, at start. The repository's decision log keeps all jobs
in the server. Nothing to ask.

Reading: "You will set `export: off` in the config file and the running server skips the next export, without a restart. Other
settings still need one; I leave them out. A config with a mistake keeps the old setting and says so in the log."

| Criterion | Comes from |
| --- | --- |
| With the server running, set `export: off`; the next export does not run | Their words: "from the config" |
| After that edit the server's process is the same one | Their words: "don't want to restart" |
| With a config that does not parse, the next export runs as before | Added, and told in the reading |
| With a config that does not parse, the log names the mistake | Added, and told in the reading |
| Constraint: the job stays in the server | The decision log |
