# @system/cli tests

Unit tests run with `node --test` over fake hosts (`fake-host.ts`); the booted profile is covered by the [smoke tests](../../app/smoke/README.md).

- `no-dsh.test.ts`: loading `src/client.ts` resolves no `@deepseek-ai/*` module;
- `cli.test.ts`, `wait.test.ts`, `release.test.ts`, `workers-quota.test.ts`: the commands and their exit codes;
- `remote.test.ts`, `used-files.test.ts`, `io.test.ts`: the `HostClient`, Workflow files read for submit, caller and confirmation;
- `items.test.ts`, `schedule*.test.ts`: `system items carry` and Schedule files.
