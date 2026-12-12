# @system/doctor tests

Unit tests run with `node --test`. They use fake hosts and a fake Loader; the booted profile is covered by the
[smoke tests](../../testing/smoke/README.md) (`doctor-rows.test.ts`, `smoke.test.ts`, `store-check.test.ts`).

- `doctor.test.ts`: the report over fake hosts, and the rows read from a Loader's entries;
- `profile-migration.test.ts`: the refusal of a profile that patches the old rows or lists a web Account under the CLI row;
- `probe-storage.test.ts`: the storage probe on a store several processes probe at once;
- `store-check.test.ts`: the read-only store walk.
