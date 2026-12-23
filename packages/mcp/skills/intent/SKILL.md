---
name: intent
description: Use when the operator asks for something in their own words and it will become a Task for System - a feature, a fix, a question to research, a direction to follow - before the Task is written, and again to compare the written Task with their words. Also when the operator asks to be questioned about an idea or a plan ("grill me", "hỏi mình cho rõ"). Looks up what can be looked up, asks only what the operator alone can decide, and gives each criterion a source. Not for a Worker that the Host started, nor for a repair whose review already says what is wrong.
---

# From an intent to a Task

The operator says what they want in a line or two, often from a phone. A Task says it in full to a Worker who never
saw that line. This skill is the way between them, and its test is that **the operator recognises the Task as theirs**.

Paths below that start with `docs/`, `.agents/` or `packages/` are under `~/.system/current/`, the installed release; in System's own
repository, use the checkout.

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

Three things found here go to the operator, because they change the wish: it **exists already**; it **goes against a
decision** (name it and its reason); or their word **means something else** in this project (say which meaning you take).

## 3. Sort what is still open

| What is open | What you do |
| --- | --- |
| A fact | Look it up. Never ask for it. |
| A choice that is easy to change later, or that a rule or an earlier answer settles | Choose, and say the choice in the reading below. |
| A choice that only they can make **and** that gives them a different result: what it is for, which of two wishes wins, what they would accept as done, their money or accounts, what cannot be undone | Ask. |

Most small requests leave nothing in the last row: ask nothing and go on.

Ask in **one message, at most three questions**, in their language. Number them. Give each your recommendation and the
reason in a sentence, worded so that "yes" takes it, and one "ok" takes them all. A question that depends on
another's answer waits for it. More than three means the request is too large for one Task: ask only which part comes
first, and propose it.

While you wait, go on with what no answer changes. Work whose result can be thrown away may start on your
recommendation; say so. What cannot be undone waits for the answer.

When **they** ask to be questioned, the limit of three falls away: go on in rounds, each holding only questions whose
earlier answers are known, until nothing that would change the result is open or they say it is enough.

## 4. Say your reading back

In their language, short enough for one phone screen:

- what they will have, and what they will **do or see** to know that it is done;
- what you chose for them, each in a few words;
- what is left out.

If nothing is open, submit right after it, without waiting for a yes: a wrong reading is then corrected early. A
correction after that is a new Task, because the Task of a Work never changes.

## 5. Write the Task

Follow the skill `system`, "Write the Task" (`packages/mcp/skills/system/SKILL.md`). What they said they will do or see comes first
among the criteria.

**Development.** `goal` is their wish and its reason; `constraints` hold their limits, the decisions found in step 2 and
what is out of scope.

**Research.** Ask for the end first: a direction ends in something that is put to use, such as a decision, a pipeline or
a workflow, and `decides` names it. `evidence` says what would change their mind, `context` what they already know or
have ruled out. A direction to follow over time is a Schedule, which is asked first (`.agents/skills/schedule-questions/SKILL.md`); each
later steer from them changes its Questions. When a result is to be built, begin again at step 1 with their first words,
and name the research Works in the `context` of the development Task.

**Their words in the Task.** A development Task is public with its pull request, and a research Task goes to outside
websites. Quote them, with a translation, only where every word may be published; otherwise say it in general terms and
keep the original in the notes.

## 6. Compare the Task with their words

Do this before every submission. Put the message of step 1 beside the Task and go both ways:

1. **From their words to the Task.** Each mark of step 1 has a criterion, a constraint or a line in the reading that says
   it is left out. Names, numbers and "not" are still exact: "only by editing the config" has not become "easier to
   configure".
2. **From the Task to their words.** Each criterion comes from their words, from a rule of the repository you can name,
   or from you. Those from you guard the wish; one that widens it goes, or is told to them in the reading.

Change the Task until both hold. If you cannot write a criterion they would recognise, something is still open: back to
step 3.

## 7. Keep what was settled

| What | Where |
| --- | --- |
| Their answer to a question | As `docs/operations/work-and-clients.md`, "Record an operator's answer", says |
| A preference that holds beyond this Task | `coordinator.md`, so that nobody asks it again |
| A new or sharper term; a choice that is hard to undo and would surprise a later reader | The project's glossary; an ADR. Both change the repository, so put them in the Task |

When the result is there, report it in the terms of your reading: what they can now do or see, then what differs from what
they asked. Criterion IDs are for the Worker. If they have to explain the wish again, write in `HANDOFF.md` what this skill
missed; the second time the same thing is missed, change the skill.

## Example

> "Let me turn the nightly export off from the config, I don't want to restart the server for that."

Looked up: the export is a job of the server; the config is read once, at start. The repository's decision log keeps all jobs
in the server. Nothing to ask.

Reading: "You will set `export: off` in the config file and the running server skips the next export, without a restart. Other
settings still need one; I leave them out. A config with a mistake keeps the old setting and says so in the log."

| Criterion | Comes from |
| --- | --- |
| With the server running, set `export: off`; the next export does not run and the process is the same one | Their words: "from the config", "don't want to restart" |
| With a config that does not parse, the export goes on as before and the log names the mistake | Added, and told in the reading |
| Constraint: the job stays in the server | The decision log |
