# @system/install scripts

[service.mjs](service.mjs) (typed by [service.d.mts](service.d.mts)) and [update.mjs](update.mjs): see the
[package README](../README.md); `bin.ts` of [`@system/cli`](../../cli/README.md) is their caller.
[upgrade-rehearsal.mjs](upgrade-rehearsal.mjs) is the `upgrade` check of [`.system/checks.yaml`](../../../.system/checks.yaml):
it runs an update from the last release to the commit under check in temporary homes.
