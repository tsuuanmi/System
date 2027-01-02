---
name: intent
description: Use when the operator asks for something in their own words and it will become a Task for System - a feature, a fix, a question to research, a direction to follow - before the Task is written, and again to compare the written Task with their words. Also when the operator asks to be questioned about an idea or a plan that is to become a Task ("grill me", "hỏi mình cho rõ"). Not for a Worker that the Host started, nor for a repair whose review already says what is wrong.
---

# From an intent to a Task

The test of a Task: **the operator recognises it as theirs**.

Paths are under `~/.system/current/`, the installed release; in System's repository, use the checkout. A session with neither, as on another device, reads each with `skill_read`, its path as `page`. The notes are in `projects/<name>/` of the Host home (`docs/operations/coordinator-notes.md`, "Which directory").

## 1. Keep their words

Copy the message. Mark each wish, name, number, limit, "not", and means they named. Drop none without saying so.

## 2. Look up what can be looked up

Read the notes, the project's glossary, decisions and README, the code and earlier Works. What **exists already**, **goes against a decision** or has meanings with different results is a question for step 3.

For a feature, go through `docs/requirements/requirements.md`, "The order of the steps", now: each deletion it finds that needs their yes is asked in step 3, all of them as one question.

## 3. Sort what is still open

- **A fact:** look it up. Never ask for it.
- **A choice that is easy to change later, or that a rule or an earlier answer settles:** choose, and say so in the reading.
- **A choice that only they can make:** ask. Such are the purpose, what they accept as done, their money or accounts, what cannot be undone.

Ask in **one message, at most three questions**, numbered, in their language, those that change the result most first. Give each your recommendation and its reason, so that one "ok" takes them all; one that depends on another's answer waits. In the same turn ask each that an item of the work list waits for with `todo_ask` on that item too, and record each answer with `todo_answer` (`docs/operations/list-of-the-work.md`, "Ask the operator"). Meanwhile submit no Work whose Task an answer could change. When **they** ask to be questioned, go on in rounds until nothing such is open.

## 4. Say your reading back

Briefly, in their language: what they will **do or see** to know it is done, what you chose for them, what is left out, and what the Task [waits for](#before-a-task-is-submitted). If nothing is open or waited for, submit right after, without waiting for a yes.

A Work's Task never changes: a later correction is a new Task. Write it in `handoff.md` at once, with the Work it holds, so that nobody merges that Work uncorrected. Wait for the Work to end; repair it if its pull request is open, else submit the corrected Task.

## 5. Write the Task

Follow `packages/mcp/skills/system/SKILL.md`, "What may a Task say?" and the section after it.

- **A feature.** Name in `context` who asked for it and what was left out or deleted. Name there too what will be counted to know that the feature is used, and below which level after which time it is proposed for removal.
- **Development.** `goal` is their wish and its reason; `constraints` hold their limits, standing decisions and what is out of scope; the first criteria are what they will do or see.
- **Research.** `decides` names what the answer is put to use in; ask when neither their words nor the notes say it. `evidence` says what would change their mind, `context` what they know or ruled out. For a direction to follow over time, ask first for a Schedule (`.agents/skills/research/schedules.md`). To build a result, begin again at step 1 with their first words, and name the research Works in `context`.
- **Their words.** Quote only where every word may be published; else speak in general terms and keep the original in the notes. A secret, or company data that may not reach a provider, is only named, there too.

## 6. Compare the Task with their words and the repository

Before every submission, go three ways; a Task that did not begin with the operator's words goes only the third.

1. **From their words to the Task.** Each mark of step 1 has a criterion, a constraint or a line in the reading that leaves it out. Names, numbers and "not" are still exact.
2. **From the Task to their words.** Each criterion, or else each sentence of `goal`, `decides` or `evidence`, comes from their words, a rule of the repository, or you. One of yours that widens the wish goes, or is told in the reading.
3. **From the Task to the repository.** Check each statement about what the program does as `docs/operations/write-a-task.md`, "Write a Task", says. Look at whose rights and which files each command in the Task uses, then run it, or say there that it was not run. No constraint keeps the Worker from a file that a criterion needs, or in which the change makes a fact untrue. What the Worker needs and cannot reach by itself, such as an earlier result, stands in the `context`.

Change the Task until each way holds.

## Before a Task is submitted

Every Task that changes a repository, also a repair, meets this and the third way of [step 6](#6-compare-the-task-with-their-words-and-the-repository).

Say how many source files and source lines it will likely change, without tests and documents. From 3 files or about 100 lines, consider two things: splitting it into parts, each right and useful alone once merged, or settling its plan first. Neither is an obligation. In System's repository 53 % of first changes up to 100 lines needed repair or failed, 79 % from 101 to 300.

Compare the files it will likely change, with tests and documents, with those of each change that is to be merged: an open pull request (`gh pr diff <number> --name-only`), a running Work (its Task, which `work_show` names and `artifact_read` reads), a finished branch (`git diff --name-only <integration branch>...<branch>`) and each other Task about to be submitted. Not counted are a pull request that is only read or parked, the draft of a group run, and what this Task replaces.

With a file in common, or when one changes an interface that the other uses, in whatever files, join the two when neither is submitted and they are one whole. Otherwise the second waits until the first is merged, closed or no longer counts: give its item `waits_for` with the id of the item of the first, with `todo_change`. That wait ends by itself when the item of the first is done; take it out when the first is closed or no longer counts, or is merged while its item goes on. When the first has no item, add one with its pull request in `pulls`.

These never wait: a Task that repairs or goes on with a change; one whose change must be merged before the other can be; a fix for an integration branch whose Check fails, for a Host that stops or loses Works, or for a security fault. When a shared file is found after both were submitted, both go on, and the one merged second is checked together with the first before its merge.

## 7. Keep what was settled

Record their answer as `docs/operations/work-and-clients.md`, "Record an operator's answer", says; a preference beyond this Task goes into `coordinator.md`. A new term, or a choice that is hard to undo, goes into the repository by a development Task. Report the result in the terms of your reading, with what differs from it.
