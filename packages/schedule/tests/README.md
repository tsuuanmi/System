# @system/schedule tests

Unit tests run with `node --test` over fake hosts (`../../cli/tests/fake-host.ts`); the booted profile is covered by the [smoke tests](../../test/smoke/README.md).

- `items.test.ts`, `schedule-check.test.ts`: `system items carry` and `--check`;
- `schedule.test.ts`: Schedule files; `schedule-naming.test.ts`: the retired name stays out of the tree.
