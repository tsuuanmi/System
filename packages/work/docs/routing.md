---
summary: Which Worker may take a step, which Work goes first, and when a whole provider is paused
covers: [packages/work/src/headroom.ts, packages/work/src/index.ts]
---
# Routing

A Worker step asks for its capability, and for `tier.<name>` too when the Work has a tier. A review inside a `development` Work asks for its capability, `review.finding`, and for no tier: the standard model reads.

## Who may take a step

An idle Worker that offers all of it and is [`headroom` or `blind`](../../../docs/operations/add-an-account.md#look). Not one that:

- for a review, is barred as a [writer of the change](#who-may-review);
- has already tried this step;
- is of a provider that found the text too long.

**A provider that blocked one Account is paused whole**, until that Account holds another login, works, or leaves the settings.

**Stand-by.** A capability that a Worker offers as `standby` ([Account](../../runtime/docs/settings.md#an-account-of-either-row)) is used only when no regular Worker can take the step: each is away, spent, barred, or busy after an Attempt of it.

## Which Work goes first

A free place goes to a repair that waits for its writer's login, then to the Works that somebody asked for, a word of the operator to the research flow included, and last to those that a [Schedule](../../schedule/README.md) or the [flow](../../research/docs/rounds.md) asked for by itself, the oldest first in each group.

## Who may review

Whoever wrote the newest change never reviews it. An Account that wrote an older part reviews only when none that wrote nothing can, now or once it is idle. None can when each Account that wrote nothing is over its ceiling, resting, signed out, paused, has tried the step or is passed over. One that is only busy is waited for. The review waits for a reset of quota only when the writers of older parts are out too, for at most an hour.

**A review goes first to another Provider than wrote the newest change**, as a judge favours what its own family of models wrote. Of the idle Workers that may take it, one never asked for it comes first, then one of another Provider, and only then count how many Attempts a login runs and its quota. It is no reason to wait: when no Worker of another Provider is among them, the review goes to one of a writer's Provider. Nor does it bring in a stand-by while a regular Worker can take the review. When several wrote the newest change, the Provider of each counts as a writer's; when nobody can say who did, that of each writer of the pull request.

- The newest change is that of the newest commit that names an Attempt and changed something. Its writers are the login of that Attempt and those of the same step that gave or left a change, with each Worker of these logins.
- **A change taken over** counts for who left it. In the first Work of the pull request and its repairs, each step that gave or left a change and has no Attempt named by a commit of the pull request adds its writers to those of the newest change: a later repair may have handed that change in as its own.
- **A clean join with the base branch is no change**: a merge of the branch with a commit of the base branch whose tree is exactly what `git merge-tree --write-tree` makes of the two without a conflict. The newest change is then looked for below it.
- **Every writer is barred** when any other merge, or a commit without exactly one trailer `Attempt:`, is newer than the newest change, or when git or the records do not say who wrote that.
- Who wrote is recorded when a review Work is admitted, or when the change is put on the pull request. The comment of the Host marks a review by the writer of an older part.
