# Agent files

What a coding agent in this repository uses besides [AGENTS.md](../AGENTS.md). Each
tool finds the same files:

| Tool | Instructions | Skills |
| --- | --- | --- |
| Claude Code | `CLAUDE.md`, which imports `AGENTS.md` | `.claude/skills/<name>` |
| Codex, Antigravity | `AGENTS.md` | `.agents/skills/<name>` |

Its tables describe a session. What a Worker started by the Host is offered is in the [runtime README](../packages/runtime/README.md#confinement).

- [`project.md`](project.md) is the profile the `craft` skills read first: this repository's commands, where its tests live and its evidence map.
- `skills/` holds only what this repository needs and no plugin supplies: [`dsh-doc`](skills/dsh-doc/SKILL.md) (where a fact about DSH or Cordis is found in the installed packages) and [`lean`](skills/lean/SKILL.md). A skill written here is a directory `skills/<name>` plus a link of the same name in `.claude/skills/`. No package is installed for a skill.
- A rule stays in its own home (`AGENTS.md`, a README, an ADR). Where a skill or `project.md` disagrees with `AGENTS.md`, `AGENTS.md` wins and the other is fixed.

## Skills from plugins

The generic skills live in plugins, one copy for every repository. Install once per
machine:

```sh
claude plugin marketplace add tsuuanmi/craft
claude plugin install craft@tsuuanmi
```

`mattpocock-skills` comes from the official Claude Code plugin marketplace.

## Which skill when

| Situation | Skill |
| --- | --- |
| Code that changes behaviour or fixes a bug | `craft:test` |
| Adding or changing a test; before calling a change done | [`lean`](skills/lean/SKILL.md): which tests are needed, and what to delete |
| About to claim done, passing, merged or booted; trusting a subagent's report | `craft:verify` |
| A fact about DSH, Cordis, a plugin's shape or a Profile row | [`dsh-doc`](skills/dsh-doc/SKILL.md) |
| Something is broken, failing or slow | `mattpocock-skills:diagnosing-bugs`, then `craft:test` |
| A question to answer from primary sources | `mattpocock-skills:research` |
| Stress-test a plan before building | `mattpocock-skills:grilling` |
| Terms, `GLOSSARY.md`, an ADR | `mattpocock-skills:domain-modeling` |
| A module's interface, a seam, testability | `mattpocock-skills:codebase-design` |
| Writing a pull request body | `mattpocock-skills:pr` |
| Writing a skill, `AGENTS.md` or `CLAUDE.md` | `mattpocock-skills:writing-for-agents` |

`craft:test` covers `mattpocock-skills:tdd`; use `craft:test`.
