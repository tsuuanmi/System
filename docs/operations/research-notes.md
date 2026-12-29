---
type: operations
status: active
summary: A loop on a timer that turns a Topic's research results into one short note for a person and keeps the Topic's Questions up to date - what it does by itself, what it asks first, how to look at it and how to turn it off.
related: [operations/work-and-clients, operations/execution-and-portability, operations/other-devices]
---

# Turn research results into short notes

A Topic that is asked again and again gives more results than a person reads. This loop keeps one short note a Topic,
and rests or narrows the Topic's Questions by what the results say.

**This repository ships no program for it.** The loop is a program of the operator beside the Host. This page describes
the pattern, as it runs on one Host, and the operations of System it stands on.

## What one pass does

A timer of the user (systemd) starts it every six hours, at a time when the Topics' Schedule does not fire.

1. **Read.** It lists the succeeded results of one Project with `research list`, takes the result's Artifact ID from
   `research show`, reads the text with `artifact read`, and remembers which Works it has used. For a Schedule's result
   the list gives [the Schedule's name](../../packages/api/README.md#a-research-result) as `topic`: where one Schedule
   carries several Topics, the program has to tell them apart. A Topic with nothing new gets no Work.
2. **Submit.** For each other Topic it submits one [`investigate`](work-and-clients.md#ask-for-research) Work with at
   most five results and the present note in `context`. The Task asks for the new note, a few lessons and a few wishes
   about Questions, in a fixed form, and says to read no file.
   - *Why `investigate`:* its step reads a repository, which a website Worker refuses, so a Claude Code or Codex Account
     answers. The text still goes to that Account's provider.
   - `repository` is an approved workspace. The Host sends the Memory of that workspace's Project along.
   - The key is made from the Topic and the results. The same request under it finds the same Work, also after the
     repository moved on. The Host refuses the key for another request, so the pass sends the Task again unchanged.
3. **Check.** The program, not the Worker, checks the answer before it writes: the form, the lengths, and that every
   address in the note stands in one of the results. A refused answer is asked for once more, under a new key. After a
   second refusal those results are left out, and the pass says so.
4. **Write.** One file a Topic, put in place by a rename: `<Host home>/projects/<project>/learning/<topic>.yml`.

   | Field | Holds |
   | --- | --- |
   | `topic`, `title`, `updated`, `work` | Which Topic, when, and the Work the note came from. |
   | `answers` | The Works whose answers belong to the Topic, so that the dashboard shows them there. |
   | `insights` | The lessons, each with `learned`, `why`, `do` (or null), `source` and `since`. |
   | `note` | Markdown of at most 300 words, each fact tied to its source. |

   [The files of learning](../../packages/ui/docs/research.md#the-files-of-learning) says which of these may be left out. A file
   of them is, as the [findings list](../../.agents/skills/research/schedules.md#keep-the-findings-list), one of the
   project that the Host neither reads nor writes; `system backup` copies it with the rest of `projects/`. Its `insights`
   are not the Insights of the [glossary](../../GLOSSARY.md), which rest on Findings and are kept with `research.record`.

A note is no proof: the Works of the results are.

## What it does by itself, and what it asks first

A program with fixed rules changes the Questions, from the results only.

| Step | Rule |
| --- | --- |
| Rest a Question: by itself | After two answers that do not differ, until a day that is written down, at most 30 days ahead. The program wakes it, not the Host. |
| Add a follow-up: by itself | One narrower Question for a point that was missing, once a Question; at most 2 a call and 6 a day. |
| Limits | At most 20 active Questions, and at least 4 stay active. |
| A new subject, a rewritten Question, stopping one for good | **Asked first.** At most three such proposals wait at a time. |

A rest is a move into `retired/` of the Schedule's directory, where [the Host asks nothing](../../packages/schedule/README.md#settings-and-questions).
Each step is one commit in the [repository of the Host home](setup.md#keep-the-host-home-under-version-control).

**Ask the operator before the loop starts,** for each Schedule, as for
[any Schedule](../../.agents/skills/research/schedules.md#give-the-topic-a-purpose): approval for one covers no other.
Say which steps it takes by itself, with these limits. Writing the notes on another machine is
[a question of its own](other-devices.md#bring-notes-to-that-machine).

## Look at it

- `systemctl --user list-timers` shows the next pass, and `journalctl --user -u <service>` what the last one said.
- `system work list` shows its Works by title; `work` in a Topic's file names the one behind the note.
- `git log -- projects/<project>` in the Host home shows each step on the Questions, and `system host status` the Schedule.

## Turn it off, or take a step back

Each part has its own switch, and the others go on:

- **The pass:** `systemctl --user disable --now <timer>`. The Schedule goes on asking; to stop that too, see
  [Schedules](execution-and-portability.md#schedule-as-a-coordinator).
- **The steps on Questions:** the switch of that program. A Question at rest then stays so until someone moves it back.
- **The writing on another machine:** the job on that machine.

To undo a rest, move the file from `retired/` back; to undo a follow-up, move its file into `retired/`; or `git revert`
the commit of the step. The next Firing reads the files as they are then.
