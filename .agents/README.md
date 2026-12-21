# Agent files

What a coding agent in this repository uses besides [AGENTS.md](../AGENTS.md). Each
tool finds the same files:

| Tool | Instructions | Skills |
| --- | --- | --- |
| Claude Code | `CLAUDE.md`, which imports `AGENTS.md` | `.claude/skills/<name>` |
| Codex, Antigravity | `AGENTS.md` | `.agents/skills/<name>` |

Its tables describe a session. What a Worker started by the Host is offered is in the [runtime README](../packages/runtime/README.md#confinement).

- [`project.md`](project.md) is the profile the `test` and `verify` skills read first: this repository's commands, where its tests live and its evidence map.
- `skills/` holds the skills of this repository, which a Worker of either adapter is offered: [`test`](skills/test/SKILL.md) (test first, each test seen red), [`verify`](skills/verify/SKILL.md) (a claim needs fresh evidence), [`lean`](skills/lean/SKILL.md) and [`dsh-doc`](skills/dsh-doc/SKILL.md) (where a fact about DSH or Cordis is found in the installed packages). [`schedule-questions`](skills/schedule-questions/SKILL.md) guides writing, timing and retiring Schedules and Questions. A skill written here is a directory `skills/<name>` plus a link of the same name in `.claude/skills/`. No package is installed for a skill.
- Development, test and research each have a skill: [`development`](skills/development/SKILL.md) (the steps of one change, from `origin/dev` to its pull request), [`test`](skills/test/SKILL.md) and [`research`](skills/research/SKILL.md) (a question answered from sources, and where the answer lasts).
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
revision can be compared with it. Deleted here: the paragraph of `test` for a
repository without a profile, with its offer of `/craft:setup`, and the section
"Scientific and numeric code" of `standard.md`. Changed here: in `test`, "Read
`.agents/project.md` when the repository has one:" is "Read `.agents/project.md`:".

## Which skill when

| Situation | Skill |
| --- | --- |
| Implementing, fixing or refactoring, from the first read to the pull request | [`development`](skills/development/SKILL.md) |
| Code that changes behaviour or fixes a bug | [`test`](skills/test/SKILL.md) |
| Adding or changing a test; before calling a change done | [`lean`](skills/lean/SKILL.md): which tests are needed, and what to delete |
| About to claim done, passing, merged or booted; trusting a subagent's report | [`verify`](skills/verify/SKILL.md) |
| A fact about DSH, Cordis, a plugin's shape or a Profile row | [`dsh-doc`](skills/dsh-doc/SKILL.md) |
| Adding, changing or retiring a Schedule or a Question; changing a cadence | [`schedule-questions`](skills/schedule-questions/SKILL.md) |
| Something is broken, failing or slow | `mattpocock-skills:diagnosing-bugs`, then [`test`](skills/test/SKILL.md) |
| A question to answer from sources: another project, a tool, this repository; a research record | [`research`](skills/research/SKILL.md) |
| Stress-test a plan before building | `mattpocock-skills:grilling` |
| Terms, `GLOSSARY.md`, an ADR | `mattpocock-skills:domain-modeling` |
| A module's interface, a seam, testability | `mattpocock-skills:codebase-design` |
| Writing a pull request body | `mattpocock-skills:pr` |
| Writing a skill, `AGENTS.md` or `CLAUDE.md` | `mattpocock-skills:writing-for-agents` |

`test` covers `mattpocock-skills:tdd` and `research` covers `mattpocock-skills:research`; use the skill of this repository.
