# @system/cli

The thin client of the [Host](../host/README.md) ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)):
every `system` command but `doctor`, `host` and `mcp` (the [command table](../app/README.md)). A library with
no Cordis entry that does not boot DSH: `bin/system` of [`@system/app`](../app/README.md) loads `lib/client.js` and
calls `main(args, home, runMcp)`; the test [`no-dsh.test.ts`](tests/no-dsh.test.ts) shows loading it resolves no
`@deepseek-ai/*` module (`bootstrap` is imported only when `system bootstrap` runs).

- `src/cli.ts`: `buildProgram` over a `HostClient`, `formatTrace`, `exitCode`;
- `src/program.ts`: `newProgram`, the `system` program the app's `doctor` and `host` commands share (`@system/cli/program`);
- `src/remote.ts`: the `HostClient` over the Host's socket, derived from the operation table (one call policy for the CLI and `system mcp`);
- `src/client.ts`: `main` and `openCurrent`; `src/io.ts`: caller, secrets, confirmation and error lines;
- `release prepare` is `prepareRelease` of `@system/install`;
- `buildProgram` takes `Extension`s: commands of a package that depends on this one (`system items` is [`@system/schedule`](../schedule/README.md)'s), which `bin/system` hands to `main`.

It imports the Host through `@system/host` and the contracts of the other packages, never a row's entry. Other
packages import `@system/cli/io`, `@system/cli/remote` and `@system/cli/client`. Tests: [tests](tests); the commands through a real Host are the app's smoke tests.
