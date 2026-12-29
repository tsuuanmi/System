---
summary: What System must deliver, for which kinds of work, what it leaves out and how success is measured
related: ["[[docs/requirements/vision]]", "[[docs/requirements/philosophy]]", "[[docs/requirements/stability]]", "[[docs/architecture/system-architecture]]"]
---
# Purpose

System lets one Operator delegate bounded work that stays reviewable across sessions, Workers and devices. It owns continuity, authority and evidence, not the whole set of AI tools.

## Target outcomes

| Kind of work | What an accepted result must show |
| --- | --- |
| Research | A line of research names the direction it serves, changes with its findings and the Operator's steering, and ends in a result that can be put to use or in a stated reason to stop. A single result has traceable sources or reproducible methods, with counterevidence, uncertainty and limits stated |
| Development | A request became a concrete change that behaves as asked, on the exact version delivered, inside the architecture of its repository, with the checks that show it named |
| Operations | A running system meets its operational, reliability and data limits |

Three Workflows serve them: `research`, `development` and, for Operations, `engineering`. They share one ledger, one Artifact store and one set of contracts. A `research` Work answers one Task; a Coordinator takes the line from one Work to the next.

## The cycle of a product

A product goes through Research, Development and Operations, and back again. It can enter a stage again at any time.

- **Research to Development:** a finding becomes an item of the [work list](../operations/list-of-the-work.md) whose `note` says "done when": what will show that it is done.
- **Development to Operations:** a change to a product in use names the limit it must keep.
- **Operations to Research or Development:** a broken limit becomes an item of the list. Its repair starts when the Operator agrees.

Whoever coordinates keeps these rules; the Host enforces none of them. The dashboard shows [the stage and the limits](../../packages/ui/docs/operations-page.md) of a product.

## Requirements

- **Use existing clients.** A Coordinator works in any client, over MCP. The Work record does not depend on a chat.
- **Recover the same Work.** After an interruption it is reopened by its ID and shows what runs or waits, what evidence there is and who acts next. What was not recorded is not promised.
- **Verify before accepting.** A Verdict names its subject, criteria and version, and covers nothing else. A finished run, a passing Check and an acceptance are three things ([what a pass is](pass.md)). For a Work with a pull request the merge is the acceptance. Not built: a record of the acceptance of any other Work.
- **Act within delegated authority.** Sensitive or irreversible outside changes need the Operator's Approval. An unknown effect is looked up, not repeated ([Authority](../architecture/authority.md)).
- **Use the best authorized path.** Prefer one capable Worker for the whole outcome, and match each step to its permissions and the place of its data.

## Non-goals

No second chat interface, no project-memory product, no general coordinator, no model runtime, no multi-tenant operation. A provider's limit, access to data or an idle machine gives no authority.

## Success measures

Two measures decide whether System is worth its cost: **accepted outcomes per Operator act** and **cost per accepted outcome**, against the best authorized way to do the whole task without it. Not built: a record of Operator acts, so a Coordinator counts them at each release.

Compare matched tasks with the same inputs and criteria. Also report latency, repeated failures, defects found late and how faithful recovery was. Give denominators, and call a missing observation unknown. Messages and finished runs are not accepted outcomes.
