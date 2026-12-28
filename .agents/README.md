# Agent files

[AGENTS.md](../AGENTS.md) wins where a file here disagrees.

- [`project.md`](project.md): the commands of this repository, where its tests live and its evidence map.
- `skills/`: [how to add one](skills/docs/SKILL.md#2-write).
- [`replay/`](replay/README.md): recorded Tasks that are run again.
- [`shared/AGENTS.md`](shared/AGENTS.md): what Workers in every repository are told.

Claude Code reads `CLAUDE.md`, which imports `AGENTS.md`, and the links in `.claude/skills/`; Codex and Antigravity read
`AGENTS.md` and `.agents/skills/`.

## Where a rule reaches

Put a rule where it holds for everyone it is meant for:

- the Host (routing, the Check, the citation gate, admission) and the required `check` on `dev` enforce it; the rest advises;
- the instructions of a [step](../packages/work/docs/workflows.md) and the Memory reach every Worker, but no session;
- `AGENTS.md` and `.agents/skills` reach who has a checkout, no website Worker. A Worker follows the skills whose description
  fits its Task;
- `shared/AGENTS.md` and the skills `test` and `verify` reach
  [Workers in every approved repository](../packages/work/docs/run-an-attempt.md#what-the-worker-is-given) that has none of its
  own, and sessions by [links](../docs/operations/connect-a-coordinator.md); a website Worker reads only the first. So it holds
  only what is true in every project and safe to publish, and names nothing of System.

## Which skill when

[AGENTS.md](../AGENTS.md#work-in-the-workspace) names the skill of each process, and the `description` of a `SKILL.md` says when
to use it. Every project on the Host's machine can use `test`, `verify`, `system` and
[`intent`](../packages/mcp/skills/intent/SKILL.md).

## Where `test` and `verify` come from

`skills/test/SKILL.md`, `skills/test/standard.md` and `skills/verify/SKILL.md` began as files of the `craft` plugin 0.1.0,
`github.com/tsuuanmi/craft` at revision `dc257bc60e65957dd6aa5bc31db3f61258e8bf90`, and were rewritten here. That repository has
no license file and the same author as this one.
