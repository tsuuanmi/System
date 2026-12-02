# @system/cli tests

Unit tests run with `node --test` over fake hosts (`fake-host.ts`, `status-fixture.ts`); the booted profile is covered by the [smoke tests](../../app/smoke/README.md).

- `no-dsh.test.ts`: loading `src/client.ts` resolves no `@deepseek-ai/*` module;
- `cli.test.ts`, `wait.test.ts`, `workers-quota.test.ts`: the commands and their exit codes;
- `io.test.ts`: caller and confirmation;
- `items.test.ts`, `schedule-check.test.ts`: `system items carry` and `--check`, which run the functions of `@system/schedule`;
- `mcp-schema.test.ts`: the MCP tools' schemas agree with the CLI's commands;
- `layering.test.ts`: `@system/schedule`, `@system/mcp-server` and the packages below them do not depend on `@system/cli`;
- `missing-service.test.ts`: `system host` without the host-process row names the missing service and exits 1 (the `system-app` row, `src/row.ts`).
