---
id: RES-0046
type: research
status: active
summary: Fourth round of the Orca study (stablyai/orca at b3008630, 2026-12-10) - fourteen System Works (twelve repository lanes, two web questions) checked against System's code and records; an upgrade plan in three stages, led by a defect this use found (the citation check reads a source file as HTML and fails a true quote).
related: [RES-0015, RES-0016, RES-0022, RES-0034, RES-0035, RES-0047, ADR-0012, ADR-0013, ADR-0020, ADR-0028, ADR-0029, ADR-0039]
---

# What System can take from Orca, round 4: an upgrade plan

**Research as of 2026-12-10; evidence for a decision, not the decision.** It follows
[RES-0015](RES-0015-orca-study.md), [RES-0016](RES-0016-orca-study-round-2.md) and a third round whose record stayed in pull
request #970 ("nothing to port now"; its results are [carried below](#round-3-carried-from-pull-request-970)). Orca (MIT, Lovecast Inc.) was read at
`stablyai/orca@b300863024c281fd0cdbb4738b270afd61195a9e`, 948 commits after round 3 and 5,299 after round 1. The
operator asked for a review of Orca by several Works and a plan to upgrade System. Nothing is ported. The operator
settled the plan on 2026-12-10 (Intent `c411581e02a8`): [what was settled](#what-the-operator-settled-2026-12-10)
names the Items; every other row stays a candidate.

Round 3 asked what Orca has for System's recorded failures and found almost nothing. This round also asks what Orca
gives its user that System's operator lacks, by the operator's own criteria: reliable scheduled autonomy, token and cost
tracking, stored sessions, fewer operator acts, and the two use cases.

## Sources

Fourteen Works on the live Host (release `aa10b685`), submitted by the caller session. Twelve ran a Workflow file kept
outside the repository (`orca-source`, spec `sha256:2091c006fd2f`: one `investigate` step with `repo.read` and
`tier.frontier` on a clone at the commit above, then `research.citation-check` version 7 with `citations-v5` on pinned
`raw.githubusercontent.com` URLs). Two asked the web (`research`, `research-lanes`).

| Lane | Work | Worker | Report | Citation check |
| --- | --- | --- | --- | --- |
| Sessions and stored history | `work:d5e48756-210f-5971-9064-1df175aba45e` | codex/2 | `sha256:d1118e0b85da` | pass, 36 of 36 |
| Agent protocols (ACP, stream parsers) | `work:ae8d0813-485a-51eb-8977-febbaf4cbe47` | claude-code/1 | `sha256:e9f71b437440` | pass, 45 of 45 |
| Quota, usage and cost | `work:dc788bee-3787-5d92-9e32-26b58287f58d` | claude-code/1 | `sha256:7e85373bfb7e` | pass, 34 of 38 |
| Automations and schedules | `work:ef75d3ab-66b2-5b31-82ab-b90b1b917244` | antigravity/1 | `sha256:0263f1e05abf` | pass, 48 of 48 |
| Coordination and planning | `work:b9d51ba6-c4fd-555a-a568-fd2bebd2fdaf` | codex/1 | `sha256:608eae7877a6` | pass, 38 of 38 |
| Working environment and its doctor | `work:5156f831-42a7-5b39-999a-1767ab67999e` | claude-code/3 | `sha256:abfd235fe34a` | pass, 55 of 56 |
| Approvals given from afar | `work:9691b8ce-3ac0-5a77-b17e-101408be756f` | claude-code/3 | `sha256:612d654aa606` | pass, 41 of 41 |
| Orca's own process and tests | `work:6afaae0d-5447-5a02-884a-d54e77750017` | claude-code/4 | `sha256:0cd6324f7418` | pass, 28 of 28 |
| Skills, MCP and plugins | `work:c1624e29-f339-5f8f-a530-62e573d7e15b` | claude-code/4 | `sha256:0712583b3713` | pass, 72 of 74 |
| Crash, restart and update | `work:ff63e3eb-c418-5381-9805-86da79a21887` | claude-code/2, then /3 | `sha256:c3eb27023fba` | **fail twice** (57 of 60; see below) |
| Research and analysis tools | `work:3855eb2d-01cc-500b-9e7c-a547de3293d2` | claude-code/2 | `sha256:c4e9e5890390` | pass, 30 of 30 |
| Releases of December (web) | `work:4549528c-d182-5501-9a0e-609a88c4ef59` | web/gemini/3 | `sha256:761b609e8668` | pass, 4 of 4 (thin) |
| Another machine over SSH (added after the operator asked) | `work:555b82c0-39bf-537c-80ed-e4980e1ec752` | claude-code/1 | `sha256:01b7114566ec` | pass, 47 of 47 |
| What users report (web, two lanes) | `work:2c7b00ed-eb22-5355-bc42-cabd2d9d5b65` | chatgpt/2, gemini/2, claude-code/2 | `sha256:bbf7cce5ba45` | pass, 34 of 36 |

A citation check confirms that a quote stands at its URL, not that the claim built on it is true (RES-0034 V-06). Four
read-only subagent studies (Sonnet, file and line references, no citation check) wrote the System side of each lane.
The caller session read the code behind each row of the plan at `dev` `aa10b685`; nothing in Orca was run and no
candidate was built or tested.

## System's records, read first

`system work report --since 2026-12-01`: 1,061 Works, Verified Success Rate 0.90, recurring failure rate 0.83 (132 of
159), Escaped Defect Rate 0.119 (36 of 303 merged Items), unassisted rate 0.76, 145 operator acts (54 Intents, 36
releases, 55 touches), cost known for 397 of 956 accepted Works ($196.05, Claude Code only).

- **`load` 49 is 24 events**, still counted twice (a hold on an inconclusive verdict; Item failcount-1). 16 of the 24 are the check Sandbox hiding a toolchain or a cache (sbx-6 and what followed it), 2
  a red `dev`, 2 a crash in a smoke test, 4 unexplained. Since 2026-12-09 the class is at 6 of 230 Works.
- **Escaped defects**, 39 Items since 2026-12-01: 13 a wrong or under-specified Item line, 12 no test of the
  behaviour, 7 a test only in a later tier, 4 environment, 3 other; 10 were found by a Critique.
- **Usage**: every Claude Code attempt has a cost; Codex and Antigravity attempts have tokens and no cost (`partial`,
  125 attempts); web attempts have none (571).
- **The stable gate** ([stability.md](../requirements/stability.md)) has no box checked; S3 asks for a crash that loses
  nothing and for one update and one rollback exercised.

## What this use of System found

**The citation check fails a true quote in a source file.** The crash-and-update Work failed twice on source `s8`, a C
file served as `text/plain`. The quote stands at line 251 of that file at the pinned commit; the check's own evidence
(`sha256:739dd73e2d42`) holds the page's hash, `wordRatio` 0 and an empty passage. `normalize` in
`packages/verifiers/src/citations.ts` removes `<[^>]+>` from every page whatever its content type, so in a source file
everything between a `<` and the next `>` is dropped: the 12,763 characters of that file become 6,879, without the
quote (reproduced by the caller with the same two expressions). Under `citations-v5` a readable page with none of the
quote's words is a **fail**, so the Work was reopened once ($13.17, then $1.62) and ended failed. The seven
unconfirmed quotes of the three other lanes that passed are in TypeScript files and are probably the same cause (not
checked one by one). This is the first row of the plan.

Other observations from the thirteen Works:

- A question about a repository, answered with citations, has no bundled Workflow since `research-source` was retired
  (2026-12-07): `critique` returns findings, not an answer. All four rounds of this study needed one; this round kept
  it as a 45-line file outside the repository.
- Three lanes ran on Codex and Antigravity and report no cost, so the study's cost is known for ten of thirteen Works
  ($32.28).
- One web attempt wrote no output block and was retried on another Account by the Workflow; no caller act was needed.
- `work_report` through `system mcp` is larger than the calling session accepts in one result; the caller read it from
  a file.

## The plan

### Stage 1: inside the stable-use freeze

Each row is a fix or a rehearsal of what exists, sized for one Worker attempt, and adds no plugin, planner or format.

| # | Candidate | From | System today | What shows it pays |
| --- | --- | --- | --- | --- |
| 1 | The citation check strips tags only from an HTML page (by content type); a `text/plain` page is matched as it is. A new verifier version. | this use | `citations.ts` `normalize`: `.replace(/<[^>]+>/g, ' ')` on every page | work:ff63e3eb verified again passes; no quote in a source file is unconfirmed for this reason |
| 2 | The upgrade rehearsal writes a Work under the new release before it reverts, and the previous release then reads the store or refuses it with the records unchanged. | crash lane (Orca's write floor and "your profile has not been changed") | Records are strict objects with no version (`packages/work/src/record.ts`); the rehearsal updates and reverts; no test of an older release reading newer records was found | S3's rollback box rests on a run, and a release that adds an event field shows it before `system update --to` is needed |
| 3 | One smoke test through a real Host: a held Work is approved, the Host is killed, and after the restart the Approval and the pinned criteria are there and nothing is asked again. | crash lane | Host recovery is tested through a real Host for a lost attempt, an effect and `work wait`; for an Approval only in process (the fact sheet did not search exhaustively) | S3's first box ("loses no Work, Artifact, criteria or Approval") has a test for each noun |
| 4 | Before the first check of a verify, each tool a check's command starts is run inside the same Sandbox (`--version`); one that cannot run gives the `load` verdict at once, naming the tool. | environment lane (Orca runs `--version` on git and gh; its doctor only looks on `PATH` and would pass a broken Python) | `check-run.ts` runs only pnpm (`pnpmOn`) and tests that `*_HOME` paths exist | a `load` verdict names the tool before any check spends time; `load` events per week |
| 5 | An Approval names the Hold it was shown: `approval.decide` takes the step and subject the client displayed and is refused when the Work awaits something else. | approvals lane (Orca fences an approval by item revision) | `decide` takes the Work's `awaiting` step at the moment of the call (`packages/work/src/approval.ts`); the operation carries only Work, decision and reason | matters more once ADR-0039's form is answered from a phone; a stale Approval refused in a test |

Row 1 is a defect with a reproduction. Rows 2 and 3 are boxes of the stable gate. Rows 4 and 5 are smaller: `load`
is 6 of 230 Works since 2026-12-09 (as the report counts it, not yet read by cause), and no stale Approval is on
record.

### Stage 2: measure before any mechanism

- **Red-first stays a prompt.** Orca's process lane proposes a mechanical check (the changed tests fail without the
  source change). System had one and deleted it (SS), and PLAN.md twice records "no mechanism" after counting (none of
  8 attempts skipped red under the prompt of redfirst-1). Orca's own record does not support a mechanism either: of 41
  reverted pull requests in 14 days, 37 had tests. Count again as PLAN.md says; the larger cause of Escaped defects is
  now the Item line (13 of 39), which ADR-0029 carries.
- **Hours from merge to detection** for each Escaped defect, from records System already holds. Orca's median from
  merge to revert is 4.8 hours; System reports the rate and not the delay.
- **Failures of class `unknown`** per Runtime. System reads the CLI's own status first (`api_error_status` 429 and
  401) and the vendor's words only at one boundary (`vendor-text.ts`); Orca reads each CLI's stop reason. The count
  says whether a typed stop reason is worth reading.

### Stage 3: after the stable release, each with its trigger

| Candidate | From | Trigger |
| --- | --- | --- |
| A dated price table as an Artifact, so a Codex or Antigravity attempt has a cost estimate that names its table; an unpriced model is unknown, never 0 | quota lane (Orca fixed stale price tables four times in two weeks) | the operator wants cost per verified Work compared across Providers; today 125 attempts are `partial` |
| Search across stored attempt logs by text (a scan first, an index only if the scan is slow), results named by Artifact ID | sessions lane | a third diagnosis that reads Works one by one; rounds 3 and 4 both classified `load` that way |
| Per citation: the final URL after redirects and the extraction method; a PDF or document source turned to text by a named converter | research lane | PLAN.md's research-quality trigger, or a Research Work whose PDF source cannot be read |
| Resolved tool paths and versions in the check environment digest (ADR-0028) | environment lane | a verify-again that missed a changed toolchain |
| Antigravity through `agy acp` | protocols lane | see the first decision below |
| A skill set pinned and hashed per attempt | capabilities lane | a Work fails for want of a skill (PLAN.md, Future) |
| The citation fetch connects to the address it checked (DNS rebinding) | research lane | already a known limit in the verifiers' README |

### Decisions only the operator can make

All three were settled on 2026-12-10 ([below](#what-the-operator-settled-2026-12-10)); the text is what was put to
the operator.

1. **Antigravity run headless.** Orca removed its `agy -p /usage` reader on 2026-11-26: "agy supports outside clients
   only through ACP, and headless agy runs have been reported to get Google accounts flagged"; it came back on
   2026-12-01 off by default behind a risk notice, after "the Antigravity team asked outside tools not to check
   usage". System runs `agy -p` for every Antigravity attempt and `agy -p /usage` for each quota reading older than
   ten minutes. Today `system workers` shows antigravity/2 unavailable, its usage read answering "Your current account
   is not eligible for Antigravity. Verify your account to continue"; nothing on record says why. Antigravity is not a
   qualified Runtime of the stable gate. Options: accept
   the risk as it is, read `/usage` less often, or try one `agy acp` adapter (ADR-0020 rejected ACP for the three
   CLIs on token counts; Orca uses ACP for Antigravity only).
2. **A bundled Workflow for a question about a repository's source**, with the citation check: restore it (the file
   exists), or keep it outside until a use other than this study needs it.
3. **A missed scheduled Pass.** The timer has `Persistent=false`, tested as such, so a Pass missed while the machine
   was off does not run. Orca runs the latest missed slot once within a grace period. No missed Pass is on record;
   this is a choice, not a defect.

## What the operator settled (2026-12-10)

In a grilling session over this record and [RES-0047](RES-0047-javis-os-study.md); Intent `c411581e02a8`
(`sha256:c411581e02a8a3c9ff6c9279e37d439fe58eec4c965dedb2960c973f7eb898ac`).

| Settled | Carried by |
| --- | --- |
| Nothing is ported from Orca; new capabilities stay in Stage 3 with their triggers | no Item |
| Row 1: tags are removed only from an HTML page | Item citetext-1; Escaped defect `sha256:0686eca830d8` on citev5-1 |
| Row 2: the rehearsal shows what a revert does to the store | Item revertstore-1 |
| Row 3: an Approval and the pinned criteria survive a killed Host | Item apprkill-1 |
| Row 4, the tool probe: deferred until `load` is counted once and read by cause for a week | Items failcount-1, reportcause-1 |
| Row 5, an Approval names its Hold: a requirement for ADR-0039's Items when they open | no Item |
| Antigravity: no quota read, `agy -p` attempts stay, no ACP adapter | Item agyusage-1 |
| The repository-source Workflow stays outside the bundle; red-first stays a prompt; the timer stays `Persistent=false`; one stall tier | no Item |
| Pull request #970 is closed and its results are carried here | this record; Item failcount-1 |

What was measured before the Items were written, on release `6c11d27f` in a scratch home: a Host that finds one Work
record it cannot parse exits with code 1 and names the record; `system doctor --json` says the Host is not answering
and the required row `work` is not mounted; the record stays in the store. A revert to a release that cannot read the
store is therefore refused by the Host not starting, which `system update --to` answers by switching back.

A step on another Machine (GLOSSARY: **Machine**) has five settled decisions and no Item:

- Its purpose is the load of the shared machine (ADR-0014).
- There is still one Host; the other Machine runs no Host and keeps no store (ADR-0007).
- An attempt or a check there runs in the Sandbox; a Machine that cannot build it is refused.
- No server is installed there: each step is one batch `ssh` command the Host starts, against a host key the operator
  pinned (no trust on first use); host names and key paths come from config.
- An `ssh` exit without the remote command's exit code is recorded as unknown and is not run again until a probe
  shows the command is dead.

A later round settled the rest (a credential stays on its Machine, hashed bundles carry the code and the result,
checks first, nothing before the stable release):
[ADR-0040](../decisions/ADR-0040-a-step-may-run-on-another-machine-over-ssh.md), proposed.

## Round 3, carried from pull request #970

Orca was read at `f322e816` on 2026-12-07 by four read-only lanes against System's records of 2026-11-26 to
2026-12-08 (branch `docs/orca-study-round-3`, commit `bb37627b`). Two results:

- **Nothing was ported.** Candidates kept with a reason not to take them then: a Codex price table (about 5% of
  attempts had partial cost); re-pinning a Task whose base moved (no data tied `conflict` to base age); a scan of test
  sources for sleeps (it would flag the condition wait and miss the recorded races); running the whole `unit` set
  beside the selection (no Escaped defect was a selection miss); naming the Work that turned the base red (3 events in
  12 days).
- **`load` 30 was 15 verdicts**, each counted again by the hold that follows it; 12 of the 15 were the check Sandbox
  hiding a toolchain under the home, 3 a red `dev`. That is Item failcount-1, and the GLOSSARY entry for Outside
  failure now says what the cause `load` is.

## A step on another machine over SSH

The operator named one feature to learn from Orca: a Worker on another machine reached over SSH, and settled its
first decisions on 2026-12-10 ([above](#what-the-operator-settled-2026-12-10)); the design is not finished. What the
lane and a fact sheet of System (Sonnet, not read again by the caller) found:

- **Orca installs a long-lived server on the other machine** (`orcad`, versioned directories, update and rollback,
  a legacy relay still bridged) and keeps the repository, worktrees, terminals and agents there; the laptop keeps the
  UI over a tunnel. Most of that exists because a terminal must outlive the client.
- **Orca copies no sign-in**: git and the agent CLIs are signed in by hand on that machine. **It runs the agent in no
  Sandbox there**, trusts an unknown host key on first contact, and checks no digest on files that come back.
- **One rule is worth taking as it is**: over the system `ssh`, a command whose channel close was not confirmed is
  reported as an unconfirmed end, because the local `ssh` exiting "cannot prove remote command termination". That is
  System's rule for an effect of unknown outcome, at a new boundary.
- **System has no decision on this.** ADR-0007 is one Host per machine; ADR-0001 defers a distributed control plane;
  the stable scope does not name it and would read it as a new integration and a change of authority. Two seams
  exist: `WorkerPort` (a whole attempt; the `web` Runtime uses it) and `Spawner` (one process; Workers and checks
  share it). Everything else is local: the worktree is added from a local repository path, a process is known by its
  pid and `/proc` start time, the Sandbox command is built from local paths and hides `~/.ssh`, credentials are local
  files or environment, and the result is read from a local directory. `command: ssh host claude` in an Account row
  would not work.
- **The one purpose on record** is load: on 2026-11-20 the shared machine stood at a load average of about 274 on 256
  cores and checks timed out (ADR-0014).
- **A caution from [RES-0047](RES-0047-javis-os-study.md)**: Javis records a user whose Claude plan account was
  locked after running unattended on a VPS. One report, cause not stated; it bears on where an Account's credential
  lives when a step runs elsewhere.

The lane's own sketch for System, not checked against the code: no server on the other machine; one batch `ssh` per
step with a pinned host key; the pinned commit goes over as a `git bundle` and the result comes back as a bundle and
a tar that the Host hashes; the step runs under bubblewrap there with a throwaway home.

## Not to take

- **Resuming a Worker's session, a session journal, idle compaction.** ADR-0020 decision 8, measured in
  [RES-0022](RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md). Orca reverted "keep chats alive through a
  restart" three times since 2026-11-26 and declines live handover on Linux.
- **ACP or an agent server for Claude Code and Codex.** Orca does not use ACP for either; each of its ACP agents
  still needs its own dialect.
- **A coordinator, a model scheduler, a gate an agent may answer.** Orca's coordinator entry points are retired, its
  gates are answered by whoever coordinates the run, and a worker's own report releases dependents. System's plan
  Workflow, pinned Item graph and human commit are stricter (ADR-0012).
- **Approval through a chat channel.** Telegram, Slack and Discord record a connector key, not a person; only the
  paired phone authenticates, and it authenticates a device.
- **Cutting tests to speed up.** Orca removed 93% of its test files on 2026-11-21 and the count grew back.
- **Login-shell `PATH`, shared dependency directories, a plugin marketplace, the desktop updater.** Desktop concerns,
  or the cause of `load` and not its cure.

## What Orca's users and its own record say

The web lanes (34 of 36 quotes confirmed) report lost or stuck sessions after crashes and updates, false "done"
states, merge pain from overlapping ownership, and quota burned several times faster by parallel agents. What no tool
in the reports solves is knowing the result is right. That is where System already differs: a verdict bound to an
exact Artifact, one writer per Item, a human approval. Orca's December releases go toward account switching on a
usage limit, phone pairing and chat connectors; System routes by Headroom before the limit and takes an Approval
through `system mcp`.

## Not verified

- The four fact sheets' file and line references, beyond the rows of Stage 1 and the three decisions.
- The crash lane's report: its citation check failed (57 of 60 confirmed); `s8` was confirmed by hand, the two other
  unconfirmed quotes were not.
- The releases lane rests on four sources.
- Rows 2 and 3 rest on fact sheets (Sonnet, not read again by the caller except where an Item anchors a line). The
  rehearsal asserts nothing about the store after the revert; its updates do store Works (the release check under
  the old release, the `afterInstall` check under the new one). What a Host does with a record that fails its schema
  was then measured by hand (above); what `system update --to` does after that refusal was read in its tests, not
  run. No smoke test approves a held Work and then restarts the Host; in process,
  `packages/work/tests/host.test.ts` (resumeok-1) covers an Approval followed by the next Host and asserts the status
  and the effect, not the pinned criteria.
- No candidate was built; sizes are estimates.
