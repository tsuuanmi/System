---
summary: Which Worker takes a step, how long a step waits, and what happens when none is left
covers: [packages/work/src/headroom.ts, packages/work/src/index.ts, packages/work/src/names.ts]
related: ["[[packages/work/docs/accounts]]"]
---
# Routing

Code: `candidates` and `awaited` in `src/index.ts`, `src/headroom.ts`. A Worker step asks for its capability, and for `tier.<name>` too when the Work has a [tier](submit-a-work.md#the-tier). A review inside a `development` Work asks for its capability, `review.finding`, and for no tier: the standard model reads.

## Who may take a step

An idle Worker that offers all of it and is [`headroom` or `blind`](accounts.md#the-states). Not one that:

- for a review, [wrote a part of the change](review.md#who-may-read-it);
- is [spent for this step](#when-an-account-is-unavailable);
- is of a provider that is passed over, or of one that found the text too long.

A repair goes to [the login that wrote the change](repairs.md#who-takes-it) while that one can take it. [A lane](workflows.md#who-takes-a-lane) has a rule of its own.

**Different providers.** Steps of one Work with the same capability go to different providers (the part of a `ref` before the slash) where a Worker of an unused one is registered: the step waits for that one, and the Work fails when it is spent. A Work that reviews its change is not held to this.

**Stand-by.** A capability that a Worker offers as `standby` ([Account](../../runtime/docs/settings.md#an-account-of-either-row)) is used only when no regular Worker can take the step: each is away, spent, barred, or busy after an Attempt of it.

**A former name.** `src/names.ts` holds the one former name of a Workflow, which settings and stored Works can still have. The Host takes it as the name of now when it reads what a Worker offers, when a Schedule is read, when a step asks, and when an Attempt is settled; the dashboard shows the name of now. Two names of one capability are one offer, and the regular one wins over the stand-by. A new Work cannot ask for it.

## The order

The first of these that tells two Workers apart decides:

1. For a review: a login that neither runs nor gave a review of the same head.
2. One never asked for this step.
3. The login that runs the fewest Worker Attempts now.
4. `headroom` before `blind`.
5. The one whose weekly window resets first, within 48 hours.
6. The most headroom under the ceiling, by the fullest window.
7. The one used least recently, then the one registered first.

## When an Account is unavailable

After an Attempt that ends `unavailable` the step opens again in the same Work, for a Worker that has not tried it.

- `quota`, `overloaded` (a server fault, a time-out, no connection or answer): the Account [rests](accounts.md#how-long-an-account-rests). Outside a pool the step may ask it once more when it is back.
- `signed-out`: it rests, and is spent for this step.
- `too-long`: it does not rest. The step goes to no Worker of that provider.

Any other failure ends the Work, but a [lane](workflows.md#when-a-lane-drops-out) may drop out, and once each a [time limit with a change](run-an-attempt.md#the-time-limit) is gone on from, a review inside a Work [without its last line](development.md#what-ends-the-work) is asked for again, and the text before a failed `citations.quote` step is written again.

## Wait for an Account

- **A busy one** is waited for without a bound.
- **One that is away** is waited for when it is known to be back within 60 minutes of the time the step became ready. A Worker that can take the step sooner gets it. If no return is known or the first is later, the Work fails at once.

A refused login has no known return: a person must renew it. A second rest starts no new hour; only an Attempt that reached its time limit with a change does. Time in a queue is left out, but a restart forgets it, and the Work can then fail. A step of a pool waits for no return.

## When no Worker is left

Once no Worker is busy or waited for and no other step runs, the Work fails and says of each Worker why.
