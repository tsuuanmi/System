---
id: ADR-0029
type: decision
status: accepted
date: 2026-12-08
summary: "An Item's line rests on Anchors (a file and a verbatim excerpt) that a deterministic rule of the shared Item parser checks, and a develop Item names a test through a real entry point; task_new refuses a line that breaks the rule in every repository. Every Escaped defect names its Guardrail. The caller's judgement rules ship as the skill item-line, linked into the user's skills by the install."
related: [ADR-0012, ADR-0013]
---

# An Item's line rests on checked Anchors

Settled by the operator on 2026-12-08 (Intent `6460d21b82c4`).

## Context

On 2026-12-08, 6 of 33 Items merged that day escaped (18%). Nearly every Escaped defect recorded since 2026-12-07
has the same cause:

- the calling session wrote the Item's line on a fact nobody had checked, or prescribed a mechanism without
  thinking it through;
- the Worker built exactly what the line said, and its tests drove stand-ins, not the real entry point;
- so the checks passed. They confirm that the code matches the line, not that the line is true.

Examples:

- carrybase-1 named the wrong place to change, and three Items in a row changed nothing in use.
- webtext-1 said only test stand-ins throw a text that real Chrome throws.
- webdead-2 said "no code reads it" of a key of a public format.
- updwait-1 and sbxpre-1 were tested through a stand-in probe and a direct call.

The rules that would have caught these were kept in a session's memory, and were broken four times in one day.

[ADR-0013](ADR-0013-models-decide-what-to-try.md) deferred `guardrail.yaml` and a Model check of Done when until
measures asked for them. They ask now. This ADR picks a deterministic rule instead of a model.

## Decision

1. **Anchor.** A claim an Item's line makes about the code points to an Anchor. An Anchor is a backticked
   repository path followed by `: "<excerpt>"`, where the excerpt is a verbatim part of that file and holds no `"`.
2. **The rule.** The shared Item parser checks an open line deterministically:
   1. it has at least one Anchor;
   2. each Anchor's file exists at the Task's base and holds the excerpt, whitespace normalised;
   3. every backticked path exists there unless the line writes it `new <path>`;
   4. a `develop` Item that names a source file names a test under one of the repository's `entryTests`
      directories (a key of `.system/repository.yaml`), or says `(entry: none — <reason>)`.
3. **Where it holds.**
   - `task_new` refuses a line that breaks the rule, in every repository, and says which part.
   - The `statusmd` check applies it to open lines added or changed against the integration branch.
   - A Pass skips an older line that breaks it and reports the Item as needing Anchors.
4. **Escaped defects name their Guardrail.** A defect record carries `guardrail`: a test path, a check name, or
   `none: <reason>`. `work report` and `release prepare` list the defects without one.
5. **The judgement stays in a skill.** The rules no parser can check ship as the skill `item-line` in
   `.agents/skills/item-line/`. Two examples: read why code exists before deleting it, and keep a public format
   compatible with N-1. `system install` and `system update` link it into `~/.claude/skills/`, and never over
   anything else there. The MCP instructions and the `plan` Workflow's prompt point to it.

## Consequences

- An unchecked fact can no longer reach a Worker as an instruction. A wrong mechanism still can; the Critique
  of a release range stays the layer that catches it (webfence-3 and webfence-4 would pass the rule).
- Old open lines are rewritten when they are picked, which re-checks facts that went stale.
- A Pass may run fewer Items until old lines carry Anchors.
- An Escaped defect without a Guardrail is visible open work, not a closed record.
- The install writes outside its own directory, into `~/.claude/skills/`, for one link it owns.
