---
id: RES-0053
type: research
status: active
date: 2026-12-12
summary: Mechanisms of tools that run many coding agents in parallel (isolation, conflict avoidance and merge queues, task fit, verification, unattended runs, cost, approval) against what System does today, with ten ranked proposals.
related: [RES-0025, RES-0026, RES-0030, RES-0048]
---

# Research: tools that run many coding agents in parallel and merge safely (2026-12-12)

**Research as of 2026-12-12; evidence for a decision, not the decision.** Written by one research agent of the overnight review ([RES-0048](RES-0048-overnight-plugin-review-20261212.md)) from the pages it names; it ran none of the external systems. Code Anchors are of `dev` at `be185aa4`.

Scope: gaps and mechanisms, not an inventory (RES-0025/0026/0030 cover the inventory). Web sources were read on 2026-12-12 through
WebFetch/WebSearch; "upstream documents" means their description, not something I ran. System claims carry an Anchor read from the
source. I did not read RES-0015/0017/0028/0047 in full; where a proposal might overlap them I say so.

Limits of this research: I could not fetch the OpenTelemetry GenAI spec (the old page moved; the new repo URL 404ed), Cursor background-agent
docs (redirected to a docs root), Aider, Amp, Factory, Devin, Sweep, Conductor, Claude Squad or Crystal docs. Those are "unknown" below, not guessed.
Vibe Kanban's own page says it is sunsetting (https://github.com/BloopAI/vibe-kanban, 2026-12-12), so I do not propose copying it.

---------------------------------------------------------------------------------------------------------------------------------

## 1. Isolation per agent

### What others do
- **Claude Code**: a git worktree per session on branch `worktree-<name>` under `.claude/worktrees/`; subagents get `isolation: worktree`;
  `.worktreeinclude` (gitignore syntax) copies only files that are also gitignored (`.env`) into each new worktree; `git worktree lock` on a live
  agent's worktree plus a periodic sweep that releases the lock of a dead session; worktree creation skips the repository's own git filter drivers
  because they are shell commands; isolation is enforced by blocking Edit/Write/Bash whose cwd or `git -C/--git-dir` resolves to the main checkout, and the docs
  admit `cp` or a redirect can still escape. https://code.claude.com/docs/en/worktrees.md (2026-12-12).
- **Codex cloud (legacy environments page)**: one container per task; setup script runs with internet, then secrets are removed before the agent phase,
  agent internet is off by default (or limited/unrestricted), all traffic through an HTTP/HTTPS proxy; container state cached up to 12 h, invalidated when
  the setup script, env vars or secrets change; a separate maintenance script runs when a cached container resumes (https://learn.chatgpt.com/docs/environments/cloud-environment, 2026-12-12; upstream documents).
- **GitHub Copilot cloud agent**: pushes only to one `copilot/` branch; workflows are not triggered until a person reviews its code; the person who asked
  for the PR cannot approve it; internet restricted by firewall allowlists (https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations, 2026-12-12).
- **container-use (Dagger)**: one container plus one git branch per agent environment; review with `git log --patch container-use/<env>`, merge with `cu merge`; state
  snapshots in git notes (`container-use-state` ref); content-addressed Dagger cache shared across environments. The page I read gives no credential detail
  (https://dagger.io/blog/agent-container-use and https://pkg.go.dev/github.com/dagger/container-use, 2026-12-12; the notes/refs detail is from the search summary, not the repo).
- **Jules**: one cloud VM per task with a full clone; a setup script is snapshotted and loaded on later runs (https://jules.google/docs/changelog via search, 2026-12-12).
- **OpenHands**: Docker sandbox per runtime; bind mounts or named volumes, with an optional copy-on-write overlay mode for bind mounts (https://docs.openhands.dev/openhands/usage/architecture/runtime, 2026-12-12; the page says it is legacy and slated for removal).

### What System does today
- Detached git worktree of the exact input commit, throwaway `home/`, read-only inputs, captured output commit.
  Anchor: `packages/attempt/src/workspace.ts:2`: "a detached git worktree of the exact input commit, or\n * an empty directory when no input names a commit."
- OS Sandbox hides other homes and `~/.ssh`, binds only the attempt directory read-write, keeps the network.
  Anchor: `packages/attempt/src/sandbox.ts:7`: "Hidden: the directory that holds the passwd home (`/home`; ..." and `:36`: "The network is kept."
- Warm cache shared safely: the base's built `node_modules` cached by lockfile hash, linked read-only into each worktree, so pnpm install runs only when the lockfile changes.
  Anchor: `packages/attempt/src/dependencies.ts:2`: "A cache keyed by the hash of the base's `pnpm-lock.yaml` is filled once," and `sandbox.ts:16`: "read-only, the cache of the base's built `node_modules`".
  pnpm store is per attempt: `sandbox.ts`: "`npm_config_store_dir` is set to `<attempt>/.pnpm-store`".
- Hooks cannot be planted: `sandbox.ts:10`: "`config` and `hooks/`\n *    read-only over it".

### Gap and proposal
System is ahead of most tools on filesystem and cache isolation (read-only shared cache, no hooks, hidden homes). Gaps are on the network and on build caches other than node_modules:
1. **Network is open during the agent phase** (`sandbox.ts`: "The network is kept"). Codex removes secrets and closes the network after setup; Copilot uses an allowlist firewall.
   System already runs installs in a separate step (dependency cache) so the split exists. Proposal P-NET (fix inside `attempt`, one Work): an Account option `network: allowlist | off` for a
   Worker step that needs no network (`repo.read` steps, `verify` steps). Failing test first: an attempt with `network: off` cannot connect to a local listener. Needs DSH Sandbox support for network namespaces; unknown whether `ctx.sandbox.confine` has it (not checked). If DSH lacks it, this is blocked upstream.
2. Other warm caches (Cargo target dir, `.tsbuildinfo`, Python venv) are not shared; the failure class `change:rust-test` (7) and `load` (23) suggest build time matters. Container-use and Codex both cache whole environments. Proposal: generalise `dependencies.ts` to a list of cache keys from `.system/checks.yaml` (key files -> directories). One Work, fix inside `attempt`.

---------------------------------------------------------------------------------------------------------------------------------

## 2. Conflict avoidance and merge

### What others do
- **GitHub merge queue**: builds a `merge_group` commit; settings: merge method, build concurrency 1-100, min/max group size 1-100, wait time for the minimum, status check timeout;
  a PR that conflicts with the base is removed from the queue (https://docs.github.com/en/enterprise-server@3.20/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue, 2026-12-12). I could not confirm whether GitHub bisects a failed group.
- **Mergify**: batches stacked on the base and the batches ahead; `batch_size` 1-128 or {min,max}; `batch_max_wait_time` default 30 s; groups PRs by scope/directory so one failure touches fewer unrelated changes;
  on failure it splits the batch to find the culprit (the culprit leaves, the rest merge); `batch_max_failure_resolution_attempts` caps the rounds; `skip_intermediate_results` so a flaky failure in one batch does not block others (https://docs.mergify.com/merge-queue/batches, 2026-12-12).
- **Zuul**: speculative execution assuming earlier changes pass; shared change queues for coupled projects; a window that starts at 20, +1 per merge, halved per failure, kept per project queue (https://zuul-ci.org/docs/zuul/9.4.0/gating.html, 2026-12-12).
- **Graphite**: queue unit is a stack; batches; on failure either full parallel isolation or bisection (halving each round) (https://graphite.com/docs/merge-queue-optimizations.md, 2026-12-12; batching is "private beta" per that page).
- **Jujutsu**: conflicts are stored in the commit, rebase never stops, descendants auto-rebase, resolve later by checking out the conflicted commit and amending (http://docs.jj-vcs.dev/latest/conflicts/, 2026-12-12).
- **Jules**: the presenter at Google I/O 2025 named merging parallel branches the main unsolved problem ("octopus merge"), no shipped answer (https://www.zenml.io/llmops-database/parallel-asynchronous-ai-coding-agents-for-development-workflows, secondary summary, 2026-12-12).
- **Kiro specs**: `tasks.md` is run as a dependency graph in waves; independent tasks in a wave run concurrently, waves run in order (https://kiro.dev/docs/specs/, 2026-12-12). That is a declared-dependency scheduler, like System's `after`.
- **Claude Code**: no merge logic in worktrees; the cleanup rules never delete a worktree that holds changes or unpushed commits.

### What System does today
- Merge of each change with the tip before checks, stored as an Artifact, conflict returned with file list and the tip as `base`.
  Anchor: `packages/verifiers/src/merge-with-base.ts:2`: "the merge of a change with the base's current tip ... so the checks run\n * on what would be pushed." and `:19`: "The change conflicts with the tip in `files`".
- A conflict at publish or at the merge-check reopens the Worker step on the new tip with the earlier change carried over (not dropped).
  Anchors: `packages/work/src/next-move.ts:129`: "An effect step observed as a conflict or a failed merge check (`rejected`) reopens the Worker step that lists it, on the base's new tip"; `GLOSSARY.md` carry-over entry: "its earlier change is applied onto that base for the Worker to finish, never dropped."
- Write-set avoidance: the Item has declared `files`, `item_new` warns when two open Items name the same file and neither `after`s the other.
  Anchor: `packages/work/src/index.ts:344`: "names the same file: ...; the two are not Independent (add `after` if one must come first)". The Scheduler skips an Item whose named paths overlap an in-flight one.
  Anchor: `packages/schedule/src/pass.ts:118`: "const conflictsWithRunning = async (item: ParsedStatusItem): Promise<boolean> => {".
  Weakness found: the Scheduler's overlap test is `namedPaths(item.itemLine, tracked)`, which keeps only words of the Item line that are already tracked files (`candidates.ts:24-30`). A file the Item will create (`new: true` in the schema, `packages/work/src/item.ts:27`) or a directory is not seen. I did not verify that `i.line` carries the YAML `files` list (it comes from `candidates.ts:39`, `itemLine: i.line`); if it does not, the Scheduler ignores the declared write set that `item_new` uses.
- What I did not find: batching of independent Works into one merge check, speculative testing of Work B on top of Work A's pending merge, or bisecting a failed batch. `merge-with-base.ts` merges one change with one tip. Cost of that: every merged Work moves the tip, so every other in-flight Work's check result is on an older tip and the 9 `conflict` failures plus the Stale sibling Items follow. Per Zuul/Mergify the standard remedy is to test the next change on top of the pending previous one.

### Proposals
- **P-WRITESET (fix in `schedule`, one Work, P2)**: make `conflictsWithRunning` compare the Item's declared `files` (YAML) as well as tracked words in the line, including `new: true` paths and directory prefixes (a declared `packages/work/src/` overlaps any file under it). First failing test: two Items, one declares a new file `a/b.ts`, the other declares `a/` -> second is skipped while the first runs. First verify whether `itemLine` already includes `files` (read `candidates.ts` parse of `.system/items/*.yaml`).
- **P-STACK (fix in `verifiers`+`work`, larger, P3)**: when two Works for sibling Items are both held for merge, check Work B on `tip + A` (A's commit pinned as a second parent) rather than on `tip`. Standard reused: Zuul dependent pipelines / GitHub `merge_group`. Stored the same way as the existing merge Artifact (parent chain in `GitTreeContent`). It cuts conflict-after-merge failures only if conflicts today are found at publish, not at check; measure first with `system work report` for the 9 conflicts: at which step was each found.
- **P-JJ-CONFLICT (idea, not a Work)**: jj's "record the conflict in the commit and let the next agent resolve it" matches System's reopen-with-carried-change. System already hands the conflicting files and the new tip to the agent (`merge-with-base.ts` `kind: 'conflict'`, `files`). Nothing to take; noting that "System already does this".

---------------------------------------------------------------------------------------------------------------------------------

## 3. Task decomposition and spec formats

### What others do
- **Kiro**: three files per spec (`requirements.md` with user stories and acceptance criteria, `design.md`, `tasks.md`), tasks graph run in waves; a Quick Spec skips approval gates (https://kiro.dev/docs/specs/, 2026-12-12). The page does not say EARS; I did not confirm it.
- **GitHub spec-kit**: commands constitution -> specify -> plan -> tasks -> implement -> converge, "repeat implement and converge until convergence reports Converged" (https://github.com/github/spec-kit, 2026-12-12; the page did not describe the task file format).
- **Jules**: produces a plan for review before execution; success criteria stated as a completion condition; the presenter's lesson is that objectively checkable success means less human review (zenml summary above).
- **Claude Code**: `AGENTS.md`/`CLAUDE.md` as the shared context file; scheduled-task prompts must "be explicit about what success looks like" (https://code.claude.com/docs/en/common-workflows, 2026-12-12).
- Task sizing: none of the sources I read gave a rule for "fits one run". Treat that as unknown across the industry.

### What System does today
- Item = one agent attempt of about an hour; fields `files` (path, why, new), `tests`, done-when; Anchors checked at `task_new`; Stale detection when an Anchor no longer holds.
  Anchors: `packages/work/src/item.ts:27`: "files: z.array(z.object({ path: text, why: text, new: z.boolean().optional() }).strict()),"; `GLOSSARY.md` Stale: "A `todo` Item with an Anchor that no longer holds at the tip of the integration branch".
  `plan` Workflow proposes Item lines from an Intent. This is stronger than Kiro's tasks.md on evidence (verbatim Anchors) and weaker on one thing:
- Gap: no measure of whether an Item fitted one run. System has the data (reopened 8%, p90 19.3 min). Proposal **P-FIT (fix in `work` report, P3)**: add to `system work report` a per-Item "did not fit" signal: Items whose Works exceeded N attempts or had a reopen, with their `files` count, to see whether a file-count threshold predicts it. One Work; test: a fixture record with 3 reopens is listed. No new mechanism; it answers "how do tools decide a task fits".
- Spec-kit's "converge" loop (implement then check against the spec until it reports done) is what System's `develop` Workflow with a verify step reopening the Worker already is. System already does this: `next-move.ts:129` (reopen on failing verdict).

---------------------------------------------------------------------------------------------------------------------------------

## 4. Verification before merge

### What others do
- **Jules critic**: an adversarial review of the whole generation runs before the human sees a proposed change (Google blog, dated 2025-08-08 in its changelog, via search, 2026-12-12).
- **GitHub rulesets**: required status checks, strict (branch up to date) or loose; "Dismiss stale pull request approvals when new commits are pushed" (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets, 2026-12-12).
- **Copilot**: workflows do not run until a human reviews the code; the requester cannot approve (see section 1).
- **Mergify Test Engine** (formerly Test Insights): quarantined tests still run and report but their failure is ignored for merge decisions, including in the queue; auto-quarantine of tests that fail repeatedly on the default branch; retry of a failing test inside a queue job (https://docs.mergify.com/test-insights/quarantine/, 2026-12-12, via search summary only).
- **OpenHands**: stuck detection (repeated action/observation, repeated errors, monologue, ping-pong) is a verification of progress, not of results (SDK docs https://docs.openhands.dev/sdk/guides/agent-stuck-detector, via search).

### What System does today
- Verdict bound to exact Artifact and commit; checks run on the merge of change and tip (`merge-with-base.ts`); check results reused by key (definition + toolchain + selected files tree), never by commit ID.
  Anchor: `packages/verifiers/src/check-reuse.ts:2`: "the key of a check on a commit is the hash of its definition, the toolchain ... and the tree of the files its `paths` select". That is test selection by paths with a content key; stronger than commit-keyed CI caches.
- Flaky: one controller re-run, then `flaky` classified with check and test; recurring classes reported.
  Anchor: `packages/work/src/failures.ts:41`: "if (f.outside === 'flaky') return f.failure?.check === undefined ? 'flaky' : `flaky:${f.failure.check}:${f.failure.test ?? ''}`". AGENTS.md rule: a flaky test is fixed or deleted with an Escaped defect, never quarantined. So Mergify-style quarantine is **rejected by an existing invariant**; do not propose it.
- Independent reviewer: `critique` Workflow, model-review replay research RES-0019/0020 (nothing gated on it). Evidence attached to PR: `effects/src/github.ts` creates the merge and records `rejected: 'conflict' | 'merge-check'` (line 18).
- Gap: the 23 `load` failures (checks failing under machine load) are a flake-like class that the re-run does not classify as flaky. Proposal **P-LOAD (fix in `verifiers`/`work`, P1 because it is measured)**: when a check fails and the Host's load at that time (`/proc/loadavg` is an allowed kernel ABI regex) was above cores, record `outside: 'load'` on the verdict and rerun after load drops, not immediately. I did not find whether `load` is already such a class (`failures.ts` only shows `flaky`/`process` in what I read); read `packages/work/src/pressure.ts` and `headroom.ts` first, they may already do this. One Work if not.

---------------------------------------------------------------------------------------------------------------------------------

## 5. Unattended runs

### What others do
- **Claude Code agent view**: background sessions survive restarts and sleep; states Working / Needs input / Idle / Completed / Failed / Stopped; sessions needing a person float to the top and send a notification; PR number coloured by check status; a failed session restarts from its saved conversation within 48 h; `claude agents --json --all` exposes `state` and `waitingFor` for scripts; each session uses subscription quota independently, so the docs warn before dispatching many (https://code.claude.com/docs/en/agent-view.md, 2026-12-12).
- **Claude Code changelog** (2.1.345, read 2026-12-12 at https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md): "resume workflows that failed or that you stopped ... Agents that had finished don't run again"; stop one agent of a workflow while the others continue; `--max-budget-usd`.
- **mini-swe-agent**: step limit and cost limit (default $3.00) checked before each model call, raising LimitsExceeded (search summary of mirrors; unverified at source).
- **OpenHands**: stuck detection with fixed thresholds (4 identical action/observation pairs, 3 identical failing actions, 3 consecutive monologue messages, 6 ping-pong cycles; issue #762 asks to make them configurable) (https://github.com/OpenHands/software-agent-sdk/issues/762, via search).
- **Claude Code scheduled tasks**: cloud, desktop, GitHub Actions and `/loop` options; prompts must define success because the run cannot ask.

### What System does today
- Stall = no output growth for N minutes, per-Account, wide by design (matches AGENTS.md "no progress for N").
  Anchors: `packages/runtime-cli/src/agent.ts:55`: "An attempt whose stream grows no more for this many minutes is stopped and fails \"stalled\"."; `packages/work/src/clocks.ts:59`: "wide, since a model turn can be slow".
  System's stall rule is output-growth only. OpenHands also catches an agent that keeps producing output but repeats the same failing action. For Claude/Codex CLI Workers System sees a stream, so repetition detection is possible but is a **P3**, unproven need: no recorded failure class "looping". Do not build it until `work report` shows it. Item (not Work): add a failure class `loop` only if one appears.
- Schedule: systemd calendar, `maxParallel`, `checkAt`; Pass report with Account, tokens, cache-read share and cost per Item.
  Anchors: `packages/schedule/src/schedule.ts:1` ("the file `~/.system/schedules/<name>.yaml`"), `packages/schedule/src/report.ts:15`: "| Item | Repository | Works | Outcome | Account | Tokens | Cache-read share | Cost |".
- Rate limits across Accounts: quota readers for 5-hour and weekly windows with believed reset times; unknown quota never blocks admission; slots per Account and shared sign-in key.
  Anchors: `packages/runtime-cli/src/quota.ts:2`: "how much of an account's 5-hour and weekly window is used, and when each resets."; `packages/work/src/slots.ts:1`: "a Worker's `ref` is an\n * Account with `maxConcurrentAttempts` slots".
- Resume with cache: ADR-0020 and `reopen`; Claude Code can restart a session "from its saved conversation" (agent view). System resumes a Worker's CLI session where the Runtime supports it (RES-0022 covers it; not re-read).
- Gap: a **budget cap per Pass or per Work**. System reports cost after the fact (`report.ts`). mini-swe-agent and Claude Code `--max-budget-usd` stop a run before the call. Subscription Accounts bill by window not dollars, so a cap in dollars is the wrong unit; the right unit is "share of the window". Proposal **P-BUDGET (fix in `schedule`, one Work, P3)**: `maxWindowShare` in the Schedule file: stop admitting new Items in a Pass when the used share of any Account's weekly window (from `quota.ts`) exceeds it, so a night run leaves headroom for the day. Test first: a fake quota reader at 85% with `maxWindowShare: 0.8` -> Pass skips with reason. Check first whether `headroom.ts` (work) already does this; I saw the filename only.

---------------------------------------------------------------------------------------------------------------------------------

## 6. Cost and telemetry

### What others do
- mini-swe-agent: cost per trajectory and a per-task cost limit (above).
- Claude Code: `/cost`, `--max-budget-usd`, token metrics in the changelog; pooled team budgets in the apps gateway (changelog, 2026-12-12).
- OpenTelemetry GenAI semantic conventions: the old docs page says they moved to https://github.com/open-telemetry/semantic-conventions-genai (read 2026-12-12). I could not read the new repository's span page (the raw URL I guessed returned 404), so I cannot cite attribute names or status. Unknown.

### What System does today
- Per-Work usage summary with cache-read tokens, a cache-read share (or `unknown`) and a client-side cost estimate that is explicitly not a billed amount.
  Anchor: `packages/work/src/summary.ts:59-68`: "cacheReadTokens: number" ... "The CLI's client-side API-equivalent cost estimate (not what a subscription is billed)". Honest and already better than tools that show dollars for subscriptions.
- No OpenTelemetry export: `grep -rn "gen_ai\|OTLP\|traceparent" packages/*/src` returned nothing.
- Proposal **P-OTEL (new optional plugin, P3, needs a read of the current GenAI semconv first)**: a plugin that, on each Work event, emits one OTLP span per Attempt with the standard GenAI usage attributes, off unless enabled. Reuses OpenTelemetry; cost: a dependency and a spec that was still moving when I last knew it. "Use before expansion" says wait for an operator who runs a collector. Rank low.

---------------------------------------------------------------------------------------------------------------------------------

## 7. Human approval

### What others do
- GitHub: approvals are bound to the PR's diff: a new push dismisses a stale approval (rulesets page above); Copilot's requester cannot approve; workflows wait for a human (Copilot risks page).
- Claude Code: "Needs input" group, terminal and hook notifications (`agent_needs_input`), answer from a peek panel without attaching; permission dialogs still need an attach; Remote Control can answer an agent teammate's permission prompt (changelog line 537).
- Jules and Copilot: the human gate is PR review; the agent cannot merge.

### What System does today
- Only a human operator may decide; an agent caller is refused.
  Anchor: `packages/work/src/approval.ts:12`: "if (decision.caller.type !== 'human') throw new WorkError('only a human operator approves; an agent caller cannot decide')".
- Gate paths: a change touching a gated glob is held for approval **of that commit** after its checks pass; the gate list is read from the base commit so the Work cannot edit its own gate.
  Anchor: `packages/effects/src/gates.ts:2`: "a change touching one is held for the Operator's Approval of that commit after its checks pass. The list is configuration: ... read from the base commit"; and fail closed: "undefined when the text is not a checks file ... so a caller that gates a merge holds it (fail closed)".
  This equals "dismiss stale approvals" by construction, and is stronger than GitHub's because the gate list itself is pinned.
- Gap (small): who is told. The Pass report and held Works exist (`held.ts`, `notify.ts`), and the memory notes say the five approval MCP tools vanish after `system update`. Claude Code's agent view shows that the useful thing is "what exactly is being asked" in one screen. Proposal **P-ASK (fix in `schedule`/`work` status, P3)**: the held line says the gate glob that matched, the files, the commit and the checks verdict in one row, so approval from a phone needs no `work_show`. Check `held.ts:heldLine` first; it may already do this.

---------------------------------------------------------------------------------------------------------------------------------

## Top 10 proposals, ranked

Ranking = fixes something measured in the last 1163 Works first, then cheap, then speculative. "Fix" = change inside an existing package; "Plugin" = new optional DSH plugin.

1. **P-WRITESET** (fix, `schedule`): Scheduler overlap test reads declared `files` (incl. `new: true` and directory prefixes), not only tracked words in the line. Answers `conflict` (9) and Stale siblings. First check whether `itemLine` already carries `files`. One Work.
2. **P-CONFLICT-AT** (fix, `work` report, read-only measure): for the 9 `conflict` failures record at which step the conflict was found (check merge, or publish) and how many Works were in flight. Decides whether #3 is worth building. Half a Work.
3. **P-STACK** (fix, `verifiers` + `work`): check a held Work on `tip + pending sibling` instead of `tip` (Zuul dependent pipeline / GitHub `merge_group`). Larger than one Work; do only if #2 shows conflicts are found late. Bisect/batching (Mergify, Graphite) comes after and only at a volume System does not have yet (median Work 1.1 min).
4. **P-LOAD** (fix, `verifiers`/`work`): the 23 `load` failures are check failures under machine load; record the load, re-run after load drops. First read `pressure.ts`/`headroom.ts`: it may exist.
5. **P-FIT** (fix, `work` report): "did this Item fit one run" signal from reopen count and file count, to learn a sizing rule from System's own data (no tool I read has one).
6. **P-CACHE** (fix, `attempt`): generalise the lockfile-keyed read-only cache to other build dirs declared in `.system/checks.yaml` (Cargo target, tsbuildinfo) to cut `load` and `change:rust-test` time. Codex and container-use cache whole environments; System already does it for node_modules.
7. **P-BUDGET** (fix, `schedule`): `maxWindowShare` in a Schedule so a night Pass leaves headroom in each Account's window (unit is window share, not dollars, because subscriptions). Verify `headroom.ts` first.
8. **P-NET** (fix, `attempt`, depends on DSH Sandbox network support, unverified): network off or allowlisted for steps that do not need it (Codex: secrets and network off after setup; Copilot: firewall).
9. **P-ASK** (fix, `work` status/`schedule` held line): one-row approval ask with gate glob, files, commit, verdict. Check `held.ts` first.
10. **P-OTEL** (new optional plugin): OTLP spans per Attempt with GenAI usage attributes; wait for an operator with a collector, and read the current semconv first (I could not).

Not proposed, with reason: flaky-test quarantine (Mergify) contradicts the AGENTS.md rule to fix or delete a flaky test; a hosted VM per agent (Jules) or per-agent containers (container-use) would add a layer when worktree + Sandbox + read-only cache already isolates (changeability rule: prefer deleting to adding); Vibe Kanban is sunsetting; looping-agent detection waits for a recorded `loop` failure class.

## What System already does (so do not re-propose)
- Worktree-per-attempt with pinned input commit, output captured by the adapter: `workspace.ts:2`.
- Read-only lockfile-keyed dependency cache, per-attempt pnpm store, hooks read-only: `dependencies.ts:2`, `sandbox.ts:10`.
- Merge with tip before checks, conflict returned as files plus the tip, change carried onto the new tip: `merge-with-base.ts:2,19`, `next-move.ts:129`.
- Declared write sets per Item and a warning for non-Independent Items: `work/src/index.ts:344`.
- Check results reused by content key: `check-reuse.ts:2`.
- Human-only approval of an exact commit, gate list pinned to base, fail closed: `approval.ts:12`, `gates.ts:2`.
- Stall by output growth, per-Account quota windows, slots, Pass report with tokens, cache-read share and cost: `agent.ts:55`, `quota.ts:2`, `slots.ts:1`, `report.ts:15`.

## Sources (all read 2026-12-12)
https://code.claude.com/docs/en/worktrees.md ; https://code.claude.com/docs/en/agent-view.md ; https://code.claude.com/docs/en/common-workflows ;
https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md ; https://dagger.io/blog/agent-container-use ; https://pkg.go.dev/github.com/dagger/container-use ;
https://docs.mergify.com/merge-queue/batches ; https://docs.mergify.com/test-insights/quarantine/ ; https://zuul-ci.org/docs/zuul/9.4.0/gating.html ;
https://graphite.com/docs/merge-queue-optimizations.md ; https://docs.github.com/en/enterprise-server@3.20/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue ;
https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets ;
https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent ; https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations ;
https://learn.chatgpt.com/docs/environments/cloud-environment ; http://docs.jj-vcs.dev/latest/conflicts/ ; https://kiro.dev/docs/specs/ ; https://github.com/github/spec-kit ;
https://docs.openhands.dev/openhands/usage/architecture/runtime ; https://github.com/OpenHands/software-agent-sdk/issues/762 ; https://github.com/BloopAI/vibe-kanban ;
https://www.zenml.io/llmops-database/parallel-asynchronous-ai-coding-agents-for-development-workflows ; https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/ (moved page).
