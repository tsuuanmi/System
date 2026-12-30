---
summary: Why every kind of Worker stands behind one contract, who chooses the Account, and the rules for website Workers
related: ["[[packages/runtime/README]]", "[[packages/website/README]]", "[[packages/work/docs/routing]]", "[[docs/research/RES-0018-free-research-websites]]"]
---
# Workers and Accounts

System works with any kind of Worker through one contract, whatever reaches the model: a command line, a website session or an API. A Worker or an Account can be replaced without moving the Work ledger.

- **One contract**, the `Worker` of [`work`](../../packages/work/README.md). It reports what a Worker can do, whether it is ready and how much it takes at once. Each outside protocol has a row of its own.
- **Any Worker can take a step that writes a text.** A step that changes a repository needs a Runtime with a worktree, and a supported command line.
- **System chooses** the Provider, model, tier and Account of every step ([routing](../../packages/work/docs/routing.md)). The part of a ref before the slash names the Provider, and the preference of research [lanes](../../packages/work/docs/workflows.md#who-takes-a-lane) for different Providers rests on it.
- **Subscriptions and free tiers only.** The terms of a free tier are read before its Account is listed, notably whether prompts are used for training. A paid API needs a budget that the Operator sets; none is set.
- **No service in between** that fronts several Providers carries a Worker's turn: a trial showed no practical gain.
- **Logins stay secret.** A login is a scoped handle or a file in the Account's own directory. It is never in a result, a log or an Artifact.

## When a Worker fails

- A Provider that is unavailable, an adapter that no longer fits and a process that failed are recorded as different failures.
- Moving a step to another Account is done in the open and recorded. System never works around a limit, a lock or a block, and never moves unseen.
- When a Provider says that it blocked an Account, all its Accounts [pause](../../packages/work/docs/accounts.md#when-a-provider-blocks-an-account): the same use could get the next one blocked too.
- A new way to read a Provider is compared with the old one on the same results first, for completeness and not only speed.

Not built: a version of the settings in the record of an Attempt, and a program for that comparison.

## Website Workers

They spend the quota of websites the Operator already uses, over each website's own web protocol. Only the rows of the [`website`](../../packages/website/README.md) package may do so, and its [check of a login](../../packages/ui/docs/store-a-login.md) that the Operator pastes on the dashboard: nothing else uses a private protocol of a Provider, or takes a login or an answer through an interface that is not supported. **The Operator accepts that it may be outside a provider's terms and that an Account may be restricted** ([evidence](../research/RES-0018-free-research-websites.md)).

- Off by default: no Account listed, no Worker. An Account takes one Attempt at a time unless its setting says more.
- A prompt is sent once in an Attempt, except once more after an [explicit refusal of the XSRF token](../../packages/website/docs/providers.md#gemini).
- A step whose turn gave no answer may be given out again, even when the website may have taken the turn, because it only writes a text ([routing](../../packages/work/docs/routing.md)).
- System never solves a security challenge. A proof of work that the website's own client computes is part of its protocol and is answered.
- A Worker deletes the chat it made, where the website allows it, and touches no other.
- The model and mode asked for are recorded apart from those the website reports. Usage it does not report is unknown, never guessed.
- System and its Workers never create or obtain an Account. Which ones are listed is the Operator's decision and risk.
- An Account that another person may still open gets only Tasks that hold nothing private, and no kind of work depends on it alone. No program checks this.
- A browser as the transport is optional and not planned.
