# Agent files

What a coding agent in this repository uses besides [AGENTS.md](../AGENTS.md). Each
tool finds the same files:

| Tool | Instructions | Skills |
| --- | --- | --- |
| Claude Code | `CLAUDE.md`, which imports `AGENTS.md` | `.claude/skills/<name>`, a link to `.agents/skills/<name>` |
| Codex, Antigravity | `AGENTS.md` | `.agents/skills/<name>` |

Codex documents that it follows a linked skill directory; Antigravity's documentation does not say.

- [`project.md`](project.md) is the profile the `craft` skills read first: this repository's commands, where its tests live and its evidence map.
- `skills/` holds only what this repository needs and no plugin supplies. A new skill is a directory here plus a link of the same name in `.claude/skills/`.
- `skills/dsh-doc` is a link to DSH's own documentation skill inside the installed `@deepseek-ai/dsh-agent-preset`, so it always matches the pinned DSH. It appears after `pnpm install`. Its text is DSH's, pinned by the lock file: read a DSH upgrade's diff of it as you would any dependency's.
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
| About to claim done, passing, merged or booted; trusting a subagent's report | `craft:verify` |
| A fact about DSH, Cordis, a plugin's shape or a Profile row | `dsh-doc` |
| Something is broken, failing or slow | `mattpocock-skills:diagnosing-bugs`, then `craft:test` |
| A question to answer from primary sources | `mattpocock-skills:research` |
| Stress-test a plan before building | `mattpocock-skills:grilling` |
| Terms, `GLOSSARY.md`, an ADR | `mattpocock-skills:domain-modeling` |
| A module's interface, a seam, testability | `mattpocock-skills:codebase-design` |
| Writing a pull request body | `mattpocock-skills:pr` |
| Writing a skill, `AGENTS.md` or `CLAUDE.md` | `mattpocock-skills:writing-for-agents` |

`craft:test` covers `mattpocock-skills:tdd`; use `craft:test`.
