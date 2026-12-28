---
summary: How to let the Host carry a finding by itself up to a draft pull request, see its runs and stop it
related: ["[[packages/evolution/README]]", "[[docs/operations/give-an-account-work]]", "[[docs/decisions/ADR-0003-host-and-caller]]"]
---
# Carry findings through as runs

The `evolution` row takes a finding that you or a Coordinator start through its check and its change, which has its own review and repairs, up to a draft pull request that waits for you ([what a run does and what stops it](../../packages/evolution/README.md)). It is off by default.

## Before you turn it on

- The Project is System: [the grant](../decisions/ADR-0003-host-and-caller.md#the-findings-loop) covers no other. It needs a [`pullRequest` destination](add-a-project.md#2-add-the-row).
- [Accounts offer](give-an-account-work.md) `investigate.report`, `develop.implement` with a model for the tier `frontier`, and `review.finding`.
- A `go` on a finding with `proposedBy` must come from another provider than the one that proposed it, so that needs an Account of one.

## Turn it on

In `cordis.patch.yml`:

```yaml
- id: evolution
  config:
    on: true
```

Then [restart the Host](run-the-host.md): this row [does not apply live](../../packages/host/README.md#edits-while-the-host-serves). It worked when `system evolution list` says `"on": true`, then each run with its state, its reason and its Works.

**While it is on, an open run submits its next Work by itself, at any moment.** Before a backup or a copy that has to hold every Work, see that `system evolution list --limit 100` shows no run as `running` or `waiting`, or turn the row off until you submit again.

## Turn it off

Set `on: false` and restart. No open run goes on, a Work that already runs ends as any other, and the runs continue when the row is on again. The Host closes no pull request: close the one of a stopped run yourself.

A release without the row opens the same store and leaves the runs as they are. It prints `patch: entry "evolution" not found` when the row is still in the settings. The runs continue when a release with the row serves again.
