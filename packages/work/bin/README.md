# @system/work scripts

[check-status.ts](check-status.ts): the `statusmd` check of [`.system/checks.yaml`](../../../.system/checks.yaml), which
validates STATUS.md with the parser of [status-parse.ts](../src/status-parse.ts); see the [package README](../README.md).

[check-items.ts](check-items.ts): loaded by `check-status.ts` when `.system/items/` exists; checks each Item file against `itemSchema`, the file name and `id`, duplicate and unknown IDs, cycles, the Anchor rule against `SYSTEM_CHECK_BASE`, and that `.system/item.schema.json` is the generated schema.

[item-schema.ts](item-schema.ts): writes `.system/item.schema.json`, the JSON Schema of `item@1` ([item.ts](../src/item.ts)); run `node packages/work/bin/item-schema.ts` after changing the schema.
