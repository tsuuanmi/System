# @system/cli tests

Unit tests run with `node --test` over fake hosts (`fake-host.ts`, also used by the tests of `@system/schedule` and `@system/mcp-server`); the booted profile is covered by the [smoke tests](../../app/smoke/README.md).

- `no-dsh.test.ts`: loading `src/client.ts` resolves no `@deepseek-ai/*` module;
- `cli.test.ts`, `wait.test.ts`, `workers-quota.test.ts`: the commands and their exit codes;
- `remote.test.ts`, `used-files.test.ts`, `io.test.ts`: the `HostClient`, Workflow files read for submit, caller and confirmation;
- `missing-service.test.ts`: `system host` without the host-process row names the missing service and exits 1 (the `system-app` row, `src/row.ts`).
