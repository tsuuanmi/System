# @system/cli tests

Unit tests run with `node --test` over fake hosts (`fake-host.ts`, `status-fixture.ts`); the booted profile is covered by the [smoke tests](../../testing/smoke/README.md).

- `no-dsh.test.ts`: loading `src/client.ts` resolves no `@deepseek-ai/*` module;
- `cli.test.ts`, `wait.test.ts`, `workers-quota.test.ts`, `submit.test.ts`: the commands and their exit codes;
- `hold.test.ts`: `holdDecision` formatting for held merge commits, inconclusive verdicts, Outside-failure holds and unknown effect outcomes;
- `io.test.ts`: caller and confirmation;
- `outlook.test.ts`: `awayOf` parsing of `systemctl --user show` properties;
- `probe-host.test.ts`: `probeHost` distinguishes a silent (busy) socket from a missing Host;
- `remote-url.test.ts`: `remoteUrl` reads the repository's configured remote (`origin` by default);
- `items.test.ts`, `schedule-check.test.ts`: `system items carry` and `--check`, which run the functions of `@system/schedule`;
- `mcp-schema.test.ts`: the MCP tools' schemas agree with the CLI's commands;
- `layering.test.ts`: the cli lists `@system/schedule` and `@system/mcp` and `bin.ts` loads them by name (the layer rule is the `layers` check, ADR-0025);
- `missing-service.test.ts`: `system host` without the system-host row names the missing service and exits 1 (the `system-app` row, `src/row.ts`).
