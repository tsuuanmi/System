# Agent files

[AGENTS.md](../AGENTS.md) wins where a file here disagrees.

## Where a rule reaches

- The Host and the required `check` on `dev` enforce a rule; the rest advises.
- The instructions of a [step](../packages/work/docs/workflows.md) and the Memory reach Workers, no session.
- `AGENTS.md` and `.agents/skills` reach who has a checkout, no website Worker.
- [`shared/AGENTS.md`](shared/AGENTS.md) reaches Workers in every approved repository that has no such file. `test` and `verify` reach
  [only a step that names them](../packages/work/docs/run-an-attempt.md#what-the-worker-is-given), where the repository has no
  skill of that name. So all three hold only what is true in every project and safe to publish, and name nothing of System. Sessions get all three by
  [links](../docs/operations/connect-a-coordinator.md), where the install made them.

## Where `test` and `verify` come from

`skills/test/SKILL.md`, `skills/test/standard.md` and `skills/verify/SKILL.md` began as files of the `craft` plugin 0.1.0,
`github.com/tsuuanmi/craft` at revision `dc257bc60e65957dd6aa5bc31db3f61258e8bf90`, and were rewritten here. That repository has
no license file and the same author as this one.
