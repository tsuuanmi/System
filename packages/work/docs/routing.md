---
summary: Which Worker may take a step, and how long a step waits
covers: [packages/work/src/headroom.ts, packages/work/src/index.ts]
related: ["[[packages/work/docs/accounts]]"]
---
# Routing

Code: `candidates` and `awaited` in `src/index.ts`, `src/headroom.ts`. A Worker step asks for its capability, and for `tier.<name>` too when the Work has a tier. A review inside a `development` Work asks for its capability, `review.finding`, and for no tier: the standard model reads.

## Who may take a step

An idle Worker that offers all of it and is [`headroom` or `blind`](accounts.md#the-states). Not one that:

- for a review, [wrote a part of the change](review.md#who-may-read-it);
- has already tried this step ([below](#when-an-attempt-was-unavailable));
- is of a provider that is passed over, or of one that found the text too long.

A repair [waits for the login that wrote the change](#wait-for-an-account). A lane's rule is `lanePasses` in [`src/index.ts`](../src/index.ts).

**Different providers.** Steps of one Work with the same capability go to different providers (the part of a `ref` before the slash) where a Worker of an unused one is registered: the step waits for that one, and the Work fails when it is spent. A Work that reviews its change is not held to this.

**Stand-by.** A capability that a Worker offers as `standby` ([Account](../../runtime/docs/settings.md#an-account-of-either-row)) is used only when no regular Worker can take the step: each is away, spent, barred, or busy after an Attempt of it.

## When an Attempt was unavailable

After an Attempt that ends `unavailable` the step opens again, for a Worker that has not tried it. After `quota` or `overloaded`, outside a pool, the same one may be asked once more when it is back.

## Wait for an Account

- **A repair** waits for the login that wrote the change, also while others are idle: for a place without a bound, and, while it is `resting`, when it is back within 60 minutes of the time the step became ready or of that login's last start of the step. Otherwise, as when it is out of quota or signed out, the repair is routed like any step. The next two points are about other steps.
- **A busy one** is waited for without a bound.
- **One that is away** is waited for when it is known to be back within 60 minutes of the time the step became ready. A Worker that can take the step sooner gets it. If no return is known or the first is later, the Work fails at once.

A refused login has no known return: a person must renew it. For those, a second rest starts no new hour; only an Attempt that reached its time limit with a change does. Time in a queue is left out, but a restart forgets it, and the Work can then fail. A step of a pool waits for no return.
