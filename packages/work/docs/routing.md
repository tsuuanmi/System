---
summary: Which Worker takes a step, how long a step waits for an Account, and what happens when none is left
covers: [packages/work/src/headroom.ts, packages/work/src/index.ts]
related: ["[[packages/work/docs/accounts]]", "[[packages/work/docs/lanes]]", "[[packages/work/docs/repairs]]", "[[packages/work/docs/review]]"]
---
# Routing

Part of [work](../README.md). Code: `candidates`, `awaited` and `advance` in `src/index.ts`, `src/headroom.ts`. A Worker step asks for its capability, and for `tier.<name>` too when the Work has a [tier](submit-a-work.md#the-tier).

## Who may take a step

An idle Worker that offers all of it and is [`headroom` or `blind`](accounts.md#the-states). Not one that:

- for a review, [wrote a part of the change](review.md#who-may-read-it);
- was [asked before](#when-an-account-is-unavailable) and is spent for this step;
- is of a [provider that is passed over](#different-providers), or of one that found the text too long.

A repair goes to [the login that wrote the change](repairs.md#who-takes-it) while that one can take it. The first step of a lane has [its own rule](lanes.md#who-takes-a-lane).

## The order

The first of these that tells two Workers apart decides:

1. For a review: a login that neither runs nor gave a review of the same pull request at the same head.
2. One never asked for this step.
3. The login that runs the fewest Worker Attempts now.
4. `headroom` before `blind`.
5. The one whose weekly window (`seven_day`) resets first, within 48 hours: what is left of a week is lost then.
6. The most headroom: the ceiling minus the share used of the fullest window.
7. The one used least recently, then the one registered first.

A step does not wait for a better Worker that is busy, but for the two rules that follow.

## Stand-by

A Worker can offer a capability only as a stand-by (`standby` of an [Account](../../runtime/docs/settings.md#an-account-of-either-row)). It takes a step only when every regular Worker for it is `over`, `signed-out`, `resting`, `paused` or spent, or is busy and had an Attempt of the step already. A regular Worker that is only busy is waited for, but not one that the step may not go to. Where only stand-bys offer a capability, they are used.

## Different providers

The provider is the part of a `ref` before the slash. Steps of one Work with the same capability go to different providers, as `idea-a` and `idea-b` of `brainstorm`. What decides is whether a Worker of an unused provider is registered, not whether it is free: the step waits while it is busy or back in time, and fails the Work when it is spent. With no unused provider nobody is passed over. A Work that reviews its change is not held to this. To let both steps go to one provider, offer the capability on its Accounts only.

## When an Account is unavailable

An Attempt that ends `unavailable` says nothing about the Task. The step opens again in the same Work, for a Worker that has not tried it.

| It says | Then |
| --- | --- |
| `quota`, `overloaded` | The Account [rests](accounts.md#how-long-an-account-rests). Outside a pool the step may ask it once more when it is back |
| `signed-out` | It rests, and is spent for this step |
| `too-long` | It does not rest. The step goes to no Worker of that provider, whose limit is the same |

`overloaded` is a server fault, a time-out, a failed connection, or a website or command without an answer. A Worker that was stopped is spent too, except in a review or repair inside a Work, and except a program of `citations` or `engineering`.

Any other failure ends the Work, but for these:

- a [lane](lanes.md#when-a-lane-drops-out) may only drop out;
- a [time limit with a change](run-an-attempt.md#the-time-limit) is gone on from once;
- a review inside a Work [without its last line](development.md#what-ends-the-work) is asked for once more;
- after the first failure of a `citations.quote` step the text it reads is written once more, by any able Worker.

## Wait for an Account

- **A busy one** is waited for without a bound.
- **One that is away** is waited for when it is known to be back within 60 minutes of the time the step became ready. The Work holds no Slot meanwhile, and a Worker that can take the step sooner gets it. If the first return is later, or nobody can say when, the Work fails at once.

An `over` Worker is back when its windows reset, or when its rest ends if no reset is known. A `resting` one is back when its rest ends. A refused login has no known return: a person must renew it.

**Ready** is when all that the step needs was there. A restart and its own Attempts do not move that time, so a second rest starts no new hour; only an Attempt that reached its time limit with a change moves it, to its own end.

**Time in a queue is left out**: while `waiting` names a busy Account or a full Slot, the 60 minutes stand still. After two hours in a queue a step still waits for an Account that is back in 5 minutes. A restart forgets the queue before it, so a step that waits for a return after a long queue can then fail its Work.

A step of a pool waits for no return and asks no unavailable Worker again: its lane drops out. A repair has [rules of its own](repairs.md#who-takes-it).

## After a restart

The wait goes on, but for the queue. A Worker that rests after an overloaded Attempt rests until the same time. One that can be asked its quota is asked first, and gets the step when it does not answer. One that cannot be asked and was out of quota gets the step at once; if that was its second Attempt of the step, the Work can fail before the time it waited for.

## When no Worker is left

Once no Worker is busy or waited for and no other step of the Work runs, the Work fails and names each Worker:

```text
step implement failed: no Worker is left for develop.implement: fake/1 (out of quota), fake/2 (over the 80% ceiling until 2026-12-21T05:00:00.000Z), fake/3 (signed out)
```

Others you can meet: `(overloaded)`, `(resting until <time>)`, `(paused: the provider blocked <ref>, ...)`, `(wrote the change under review)`, `(the provider that answered <step>)`, `(asked by <step>)` for another lane, `(stopped with the Host)`, and the words of a Worker that found the text too long.

With no Worker registered for the capability the step waits. At admission it is enough that one is registered, whatever its state.
