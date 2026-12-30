---
summary: Which Worker may take a step, and when a whole provider is paused
covers: [packages/work/src/headroom.ts, packages/work/src/index.ts]
---
# Routing

Code: `candidates` and `awaited` in `src/index.ts`, `src/headroom.ts`. A Worker step asks for its capability, and for `tier.<name>` too when the Work has a tier. A review inside a `development` Work asks for its capability, `review.finding`, and for no tier: the standard model reads.

## Who may take a step

An idle Worker that offers all of it and is [`headroom` or `blind`](../../../docs/operations/add-an-account.md#look). Not one that:

- for a review, wrote a part of the change;
- has already tried this step;
- is of a provider that is passed over, or of one that found the text too long.

**A provider that blocked one Account is paused whole**, until that Account holds another login, works, or leaves the settings.

A lane's rule is `lanePasses` in [`src/index.ts`](../src/index.ts).

**Different providers.** Steps of one Work with the same capability go to different providers (the part of a `ref` before the slash) where a Worker of an unused one is registered: the step waits for that one, and the Work fails when it is spent. A Work that reviews its change is not held to this.

**Stand-by.** A capability that a Worker offers as `standby` ([Account](../../runtime/docs/settings.md#an-account-of-either-row)) is used only when no regular Worker can take the step: each is away, spent, barred, or busy after an Attempt of it.
