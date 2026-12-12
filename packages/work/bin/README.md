# @system/work scripts

[check-items.ts](check-items.ts): the `items` check of [`.system/checks.yaml`](../../../.system/checks.yaml) and the only Item check command: `node packages/work/bin/check-items.ts [repository-root]` (the repository of the working directory by default; exit 1 on a problem, one line when `.system/items/` is missing, a count summary otherwise). It checks each Item file against `itemSchema`, the file name and `id`, duplicate and unknown IDs, cycles, the Anchor rule against `SYSTEM_CHECK_BASE` at the commit that last wrote the file, and that `.system/item.schema.json` is the generated schema. STATUS.md is not read. Importing it runs nothing; `checkItems` is the function.

[item-schema.ts](item-schema.ts): writes `.system/item.schema.json`, the JSON Schema of `item@1` ([item.ts](../src/item.ts)); run `node packages/work/bin/item-schema.ts` after changing the schema.
