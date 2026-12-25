# Agent files

What a coding agent in this repository uses besides [AGENTS.md](../AGENTS.md). Each
tool finds the same files:

| Tool | Instructions | Skills |
| --- | --- | --- |
| Claude Code | `CLAUDE.md`, which imports `AGENTS.md` | `.claude/skills/<name>` |
| Codex, Antigravity | `AGENTS.md` | `.agents/skills/<name>` |

Its tables describe a session. What a Worker started by the Host is offered is in the [runtime README](../packages/runtime/README.md#confinement).

## Where a rule reaches

A skill reaches only what reads files of the repository. Put a rule in the first row that
can hold it for everyone it is meant for.

| A rule in | Claude Code and Codex, session or Worker | Website Worker (Gemini, ChatGPT, DeepSeek, Kimi, Muse) |
| --- | --- | --- |
| The Host: routing, the Check, the citation gate, admission of a Task | Holds | Holds; it has no Check, because it changes no repository |
| GitHub: the required `check` on `dev` | Holds | Does not apply |
| The instructions of a step in [`packages/work/workflows`](../packages/work/README.md#workflows), and the Memory | A Worker reads it in its prompt; a session does not | Reads it in its prompt |
| `AGENTS.md` and `.agents/skills` | Reads it from the checkout | Never sees it |

The first two rows hold a rule; the others advise.

The instructions of the `implement` step of the
[`development` Workflow](../packages/work/README.md#workflows) tell its Worker to read,
before anything else, the skills of the repository whose description fits its Task and to
follow them; everything else the Worker was told wins where a skill says otherwise. So a
skill reaches the Workers it is written for when its description says which Tasks it fits.

## Skills

- [`project.md`](project.md) is the profile the `test` and `verify` skills read first: this repository's commands, where its tests live and its evidence map.
- `skills/` holds the skills of this repository, for Claude Code and Codex alike: [which skill when](#which-skill-when) lists them. A skill written here is a directory `skills/<name>` plus a link of the same name in `.claude/skills/` ([`docs`](skills/docs/SKILL.md)). No package is installed for a skill.
- [`replay/`](replay/README.md) holds the replay set: recorded Tasks with their base commits, run again as replays.
- A rule stays in its own home (`AGENTS.md`, a README, an ADR). Where a skill or `project.md` disagrees with `AGENTS.md`, `AGENTS.md` wins and the other is fixed.

## Skills from plugins

`mattpocock-skills` comes from the official Claude Code plugin marketplace. A session
has it; a Worker is offered no skill of a plugin.

## Where `test` and `verify` come from

`skills/test/SKILL.md`, `skills/test/standard.md` and `skills/verify/SKILL.md` are the
files of the `craft` plugin, version 0.1.0, from `github.com/tsuuanmi/craft` at
revision `dc257bc60e65957dd6aa5bc31db3f61258e8bf90` (`skills/test/SKILL.md`,
`skills/test/standard.md`, `skills/verify/SKILL.md`). That repository has no license
file and has the same author as this one. The text is the plugin's, so that a later
revision can be compared with it. Deleted here: the offer of `/craft:setup` in `test`, and the section
"Scientific and numeric code" of `standard.md`. Changed here: the `description` of `test`
also names the occasions of [`lean.md`](skills/test/lean.md), which is this repository's own;
`test` also has the list of behaviours, the tests named in the baseline, the test of what
untested code does now, the proof of a red test and the cases in which no test comes first, and
says in a few words what its links hold, because it is to work without the files beside it;
its "Baseline" says that a Worker stays in the worktree it was given; `standard.md` leaves out
what `test` says; and in `verify`, the row "Tests pass" says which tests a
Worker runs and which the Host.

## Which skill when

| Situation | Skill |
| --- | --- |
| Coordinating: choosing the Workflow, writing a Task, following a Work, review, repair, merge, handover | [`orchestration`](skills/orchestration/SKILL.md) |
| Turning what the operator said into a Task; being questioned about an idea before it becomes one | [`intent`](../packages/mcp/skills/intent/SKILL.md), which ships with a release beside `system` |
| Implementing, fixing, refactoring or building, from the first read to the pull request | [`development`](skills/development/SKILL.md) |
| Releasing, updating the installed Host or going back; reopening `claude remote-control` when Claude Code was updated, a suspended thread does not wake or another version is wanted | [`release`](skills/release/SKILL.md) |
| Adding an Account or signing one in again; an Account that shows `signed-out` | No skill: [Sign in an Account](../docs/operations/sign-in-an-account.md) |
| Writing, moving or deleting a document or a skill; a change that moves a documented fact | [`docs`](skills/docs/SKILL.md) |
| Code that changes behaviour or fixes a bug | [`test`](skills/test/SKILL.md) |
| Adding or changing a test; before calling a change done | [`test`](skills/test/SKILL.md), with [Lean](skills/test/lean.md): which tests are needed, and what to delete |
| About to claim done, passing, merged or booted; trusting a subagent's report | [`verify`](skills/verify/SKILL.md) |
| A fact about DSH, Cordis, a plugin's shape or a Profile row | No skill: [DSH and Cordis](../docs/architecture/dsh-and-cordis.md) |
| Reaching another machine of the operator, for Checks or a Host there; taking it away | No skill: [Add another machine](../docs/operations/add-a-machine.md) |
| Something is broken, failing or slow | `mattpocock-skills:diagnosing-bugs`, then [`test`](skills/test/SKILL.md) |
| A question to answer from sources: another project, a tool, this repository; a research record | [`research`](skills/research/SKILL.md) |
| Adding, changing or retiring a Schedule or a Question; changing a cadence; sorting a Topic's results | [`research`](skills/research/SKILL.md), with [Schedules and Questions](skills/research/schedules.md) |
| Stress-test a plan that will not become a Task | `mattpocock-skills:grilling` |
| Terms, `GLOSSARY.md`, an ADR | `mattpocock-skills:domain-modeling` |
| A module's interface, a seam, testability | `mattpocock-skills:codebase-design` |
| Writing a pull request body | `mattpocock-skills:pr` |
| Writing a skill, `AGENTS.md` or `CLAUDE.md` | `mattpocock-skills:writing-for-agents` |

`test` covers `mattpocock-skills:tdd` and `research` covers `mattpocock-skills:research`; use the skill of this repository.
