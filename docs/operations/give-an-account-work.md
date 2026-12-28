---
summary: Which steps an Account takes, and how the Host carries a finding through
---
# Choose which steps an Account takes

An Account takes only the steps that its `capabilities` name. The default is `develop.implement` for a coding agent, and `brainstorm.idea` for a website, on Gemini also `brainstorm.synthesis`. While no Account offers a step, the Host refuses the Workflow that needs it.

| For | Capability | Give it to |
| --- | --- | --- |
| A change | `develop.implement` | Coding agents |
| [A review](#reviews) | `review.finding` | At least two Accounts, or one that never writes |
| [A brainstorm](#ask-for-a-brainstorm) | `brainstorm.idea`, `brainstorm.synthesis` | Coding agents, websites |
| [A question about a repository](ask-for-research.md) | `investigate.report` | Coding agents |
| [An engineering case](judge-a-running-system.md) | `engineering.report` | Coding agents |
| [Sorting research results](#sort-research-results) | `findings.sort` | Websites |

Name all that it is to take, the default too, in its entry of `cordis.patch.yml`: `capabilities: [develop.implement, review.finding]`. The edit applies without a restart.

## Reviews

A [review](work-and-clients.md#ask-for-a-review) goes only to a login that is no writer of the change. For a workspace with `pullRequest`, a `development` Work is refused while no Account offers `review.finding`, and fails after its pull request was opened when only the writer does.

## Ask for a brainstorm

Two Workers each write a proposal; a third recommends one course. The Task has `title` and `goal`, and no acceptance criteria. `--project` is optional and adds that Project's Memory:

```sh
system work submit --workflow brainstorm --project Website --task brainstorm.yml
system artifact read --artifact <result>    # the `result` that `work show` names
```

## Sort research results

`sort` merges [research results](ask-for-research.md) into findings. **Its input is text from outside, so give it to website Accounts and not to a coding agent.** The Task then goes to that website. A Muse Account must have [no connected apps](add-an-account.md#a-muse-account).

## Carry findings through

The `evolution` row takes a finding that you or a Coordinator start [up to a reviewed draft pull request](../../packages/evolution/README.md). It is off by default. It needs:

- the Project System, which alone has [the grant](../decisions/ADR-0003-host-and-caller.md#the-findings-loop), with a `pullRequest`;
- Accounts that offer `investigate.report`, `develop.implement` with a model for `frontier`, and `review.finding`;
- for a finding with `proposedBy`, an Account of another Provider than the one that proposed it.

Set it, then [restart the Host](add-a-project.md#4-restart):

```yaml
- id: evolution
  config:
    on: true
```

**While it is on, an open run submits its next Work by itself, at any moment.** Before a backup or a copy that has to hold every Work, see that `system evolution list --limit 100` shows no run as `running` or `waiting`, or turn the row off.

To turn it off, set `on: false` and restart. Open runs rest until it is on again. Close the pull request of a stopped run yourself.
