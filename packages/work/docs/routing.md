---
summary: Which Worker may take a step, and when a whole provider is paused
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

## Who may review

Whoever wrote the newest change never reviews it. An Account that wrote an older part reviews only when none that wrote nothing can, now or once it is idle. None can when each Account that wrote nothing is over its ceiling, resting, signed out, paused, has tried the step or is passed over. One that is only busy is waited for. The review waits for a reset of quota only when the writers of older parts are out too, for at most an hour.

- The newest change is that of the newest commit that names an Attempt and changed something. Its writers are the login of that Attempt and those of the same step that gave or left a change, with each Worker of these logins.
- **Every writer is barred** when a merge or a commit without exactly one trailer `Attempt:` is newer, as after a join with the base branch, or when the records do not say who wrote the newest change.
- Who wrote is recorded when a review Work is admitted, or when the change is put on the pull request. The comment of the Host marks a review by the writer of an older part.
