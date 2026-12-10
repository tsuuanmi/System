---
id: RES-0047
type: research
status: active
summary: Study of Javis OS (blogminhquy/javis-os at 50e851a2, 2026-12-10) by ten System Works (nine repository lanes, one web question) - no code is taken; what System can learn is how failures are told to the owner, what a subscription account lock looks like, and a paired record for judging a changed prompt.
related: [RES-0034, RES-0035, RES-0046, ADR-0013, ADR-0020, ADR-0029]
---

# What System can learn from Javis OS

**Research as of 2026-12-10; evidence for a decision, not the decision.** The operator asked for Javis OS to be read
the way Orca was ([RES-0046](RES-0046-orca-study-round-4.md)). Javis OS (MIT, Nguyễn Minh Quý) was read at
`blogminhquy/javis-os@50e851a23e9812a6e35dc45afd633af7a13191d5`, version 0.712.3: a self-hosted personal assistant,
one Python server of about 700 modules that runs the owner's subscription agent CLIs (Claude Code through the Agent
SDK, Codex, Antigravity, Grok) or API models behind its own MCP hub, with background work, teams of agents and a
self-improvement loop. Nothing is ported; the operator settled the three candidates on 2026-12-10
(Intent `c411581e02a8`, Items named under [Candidates](#candidates)).

Javis is an assistant that keeps an agent loop, a memory and a UI of its own; System decided against all three. What
is useful is narrower: Javis runs the same three CLIs unattended on subscriptions, at a pace of several releases a
day, and writes down each incident.

## Sources

Ten Works on the live Host (release `aa10b685`). Nine ran the Workflow file of RES-0046 under another id
(`javis-source`, spec `sha256:ff1dfbcbeb9c`); one asked the web (`research`). The brief told each Worker of the
citation check's defect found in RES-0046 (a stretch between `<` and `>` is dropped) and asked for quotes that survive
it: all 396 quotes of the nine lanes were confirmed, against seven unconfirmed and one failed Work in RES-0046.

| Lane | Work | Worker | Report | Citation check |
| --- | --- | --- | --- | --- |
| Driving the agent CLIs | `work:36474367-0442-50e9-bf7b-bf77d61f4f02` | claude-code/1 | `sha256:9cf6a967abda` | pass, 49 of 49 |
| Usage, cost and waste | `work:095d92bb-70b8-513a-8258-d3ac2f62838c` | antigravity/1 | `sha256:bdbee08cf17f` | pass, 64 of 64 |
| Background work | `work:a7d1846e-598c-5ae9-a27f-8b85517d4ebf` | claude-code/3 | `sha256:3dde9975f720` | pass, 34 of 34 |
| Teams and acceptance | `work:b8902199-32e3-5008-bb24-4fbd8281d34c` | claude-code/3 | `sha256:f695038f172c` | pass, 42 of 42 |
| Tool hub, permissions, secrets | `work:ad61b34a-5254-5875-9896-9ca9c997560a` | claude-code/4 | `sha256:394b22bc70f5` | pass, 42 of 42 |
| Memory and context | `work:d8f1533b-33da-5fa6-91d6-07983df69689` | claude-code/4 | `sha256:ebd1f6f059a4` | pass, 44 of 44 |
| The improvement loop | `work:cedc632e-1145-50d0-acd8-83315d559e22` | codex/2 | `sha256:43923c59b111` | pass, 37 of 37 |
| Update, watchdog, backup | `work:b72e2bd3-5115-5a18-ba95-97b0fd23e440` | codex/1 | `sha256:6553467a2c56` | pass, 50 of 50 |
| The project's own process | `work:92b77201-9fac-5866-8838-c8b7d3d041dc` | claude-code/2 | `sha256:776729826e10` | pass, 34 of 34 |
| What users report (web) | `work:3a4d1c66-9c3a-53c0-9577-b58a06067300` | web/gemini/3, then web/chatgpt/1 | `sha256:eb075c878a17` | pass, 9 of 9 (thin) |

A citation check confirms a quote, not the claim built on it (RES-0034 V-06). The caller session read
`server/plan_ban.py` and commit `696c4691` of Javis itself, and System's code behind each row of "Checked against
System" below, at `dev` `aa10b685`. Nothing in Javis was run. Cost is known for six of the ten Works ($13.02).

## What stands out

**A subscription account can be locked, and rotation makes it worse.** Two records in the repository:

- `server/plan_ban.py` (2026-12-09): a Javis user's Antigravity account was locked with Google's sentence "This
  service has been disabled in this account for violation of Terms of Service"; the file says Google's consumer FAQ
  calls wrapping `agy` in other apps and automated account rotation unsupported. Until then Javis read a lock as one
  more refused run and moved the same job to the next account at once. Now the first lock pauses every account of
  that plan until the owner has looked. Only the provider's own error text trips it, never an answer.
- Commit `696c4691` (2026-12-06): the Claude plan warning now says a user reported an account locked after leaving
  Javis running on a VPS on the plan. One report, recorded by the maintainer, cause not stated.

Javis does not read Antigravity usage at all; it drives the owner's chat through `agy acp` and everything else
through `agy -p`.

**The owner is told why unattended work failed, by cause.** A read-only scan with no model groups failures from every
store by a masked signature (the first error line with ids and numbers masked), sorted by count, and runs while the
server is down. A fixed rule splits failures only a person can fix (sign-in, 401 and 403, a key, quota, not
installed) from those retried once. A repeated notice rings at most three times in six hours.

**A worker's report is never the result, and Javis still fails open in one place.** Team work is accepted by
owner-set checks in code (a file holds given phrases and a minimum length, JSON has given keys, a source has a pinned
sha256), each verdict bound to hashes and a revision; a product that changed during the check turns a pass into
unknown. The project says itself that these prove structure, not correctness. Outside teams a model checker accepts,
and when it cannot run the job stays done and is marked unverified.

**Its improvement loop is more machinery than its evidence.** 164 modules of candidates, experiments, trials,
qualification and canaries; the one measured gain is a rewritten skill on one synthetic task and one engine (pass
rate 45.8% to 100%). The useful core is small: the same cases for both versions, "better" declared before the run,
the baseline wins a tie, one regression is a veto, and the person's decision names the result.

**Its release pace is not shown to be safe.** Agent sessions merge their own pull requests on green CI and every
merge is a release; a model review can approve. Of 183 fixes released since 2026-11-10, 155 could be dated: the
defect had lived a median of about 26 days, and 179 of the 183 fixes add or change a test.

## Checked against System

| Candidate from the lanes | System today | Verdict |
| --- | --- | --- |
| A provider's lock sentence is its own failure, takes the Account out of routing and waits for the operator | `vendor-text.ts` knows "not eligible for Antigravity" as signed out; the Terms-of-Service sentence matches no pattern, so the failure has no class and the Account stays in routing | candidate, with the Antigravity decision of RES-0046 |
| Checks are read from the integration branch, not from the change | `checks.ts`: "Criteria are pinned at admission from `.system/checks.yaml` at the task's base" | already so |
| The vendor's limit words are read only from a failed run | `claude-code.ts` calls `failureOf` only when `is_error` is not false | already so |
| A gate for token refresh when two processes of one sign-in start together | a Claude Code Account's token is passed in the environment (`CLAUDE_CODE_OAUTH_TOKEN`) and no process refreshes it; one attempt per Account by default | not needed now |
| A Worker's leftover processes die with the attempt | the Sandbox runs with `--unshare-pid` and `--die-with-parent` | already so |
| A hung Host is restarted | the unit has `Restart=on-failure` and no watchdog; the one recorded hang (PLAN.md, the commit lane held by a check) was fixed at its cause (`lanefx-1`) | no candidate until a second hang |
| Failures grouped by a masked cause, operator-only causes first | `work report` groups by class (`load`, `change:unit:`); a class says which check failed, not why | candidate |
| Tokens split into accepted Works, failed attempts and re-runs | `usageTotals` and `costPerVerifiedWork` sum every attempt, failed ones and failed Works included (cost known for all attempts of a Work), and nothing says which part bought nothing | candidate (a measure, no new record) |
| Structural criteria for a report beside the citation check | none | after the stable release, with RES-0035 |
| A paired record for a changed prompt or Workflow | counted by hand in PLAN.md (red-first, twice); RES-0035 is a protocol on paper | after the stable release, with RES-0035 |
| A count of scheduled Passes that did not run | none; the timer does not run a missed Pass | with the Schedule decision of RES-0046 |

## Candidates

Inside the stable-use freeze, each one Worker attempt:

1. **A lock is not a sign-out.** A failure kind for an Account the provider locked, from the provider's own error
   only; the Account leaves routing until the operator acts, nothing reads its quota meanwhile, and the other
   Accounts of that Provider pause until the operator has looked (settled). Item lockkind-1 is the reader half: a new
   kind is accepted by readers one release before a producer writes it. The producer half (Intent `6c57dcf0aaba`):
   lockkind-2 reads Antigravity's sentence, the only one on record; lockkind-3 keeps the lock across a restart and
   pauses the Accounts of the same Runtime; lockkind-4 lets only the operator clear it, with
   `system workers recheck`.
2. **`work report` names causes.** Javis groups by a masked first line of the error. System does not read the English
   `reason` of a failure (GLOSSARY, Outside failure), so the Items use the fields: reportcause-1 breaks a recurring
   class into parts by check and cause code, with the first and last time; reportoper-1 lists first the causes only
   the operator can end (`signed-out`, `toolchain`, `locked`). RES-0046 and its round 3 both had to read Works one by
   one to learn that `load` was mostly one cause.
3. **`work report` says where tokens went**: accepted work, failed attempts, attempts redone after a reopening and
   Works not accepted, from records already kept (Item reportspend-1).

After the stable release, each with a trigger: structural criteria for report Items; the paired comparison record
(when the next prompt or Workflow change is argued from counts); staged updates of the agent CLIs with a check before
new attempts use a new version (when a CLI update breaks attempts).

## Not to take

- **Model-written memory, self-learning, recall into the prompt.** Decided against; Javis's only measured gain is
  the synthetic one above, and its own A/B found a regression when sections of a prompt were cut.
- **A model that accepts**, in the Kanban checker or the review that approves a merge; and acceptance that fails
  open to "unverified".
- **Warm processes, cache keep-warm, session resume.** ADR-0020; Javis keeps its own background work off them.
- **A plugin and pack manager inside the server, a tool hub whose permission level is a header the caller sets.**
- **A known-failures list and ratchet baselines.** System fixes or deletes a flaky test and retired ratchets as petty
  failures (2026-12-02).
- **Release on every merge with an admin bypass.** A human releases.
- **A second machine.** Javis has none: its tunnels reach the same server.

## Not verified

- An earlier study of Javis OS waits in open pull request #854 (six records, 2026-12-07, at an older commit of
  Javis; none is on `dev`). This record did not read it and neither confirms nor replaces it.
- The lanes' claims about Javis beyond the two files the caller read.
- Whether a Worker can put its Account credential into an output Artifact or a commit (redaction covers the log, the
  prompt and the summary, not stored Artifacts); System's own repository has a `secrets` check, another repository
  may not.
- Whether an attempt lost to repeated Host crashes is re-dispatched without a cap.
- The web lane rests on nine sources, most of them the project's own record.
- No candidate was built; sizes are estimates.
