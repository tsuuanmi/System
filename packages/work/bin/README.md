# @system/work scripts

[check-status.ts](check-status.ts): the `statusmd` check of [`.system/checks.yaml`](../../../.system/checks.yaml), which
validates STATUS.md with the parser of [status-parse.ts](../src/status-parse.ts); see the [package README](../README.md).

[item-schema.ts](item-schema.ts): writes `.system/item.schema.json`, the JSON Schema of `item@1` ([item.ts](../src/item.ts)); run `node packages/work/bin/item-schema.ts` after changing the schema.
