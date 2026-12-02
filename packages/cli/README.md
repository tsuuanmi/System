# @system/cli

The `system` entry and the thin client of the [Host](../host/README.md) ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md),
ADR-0024): every `system` command but `doctor`, `host`
and `mcp` (the [command table](../app/README.md)). Its main (`lib/index.js`, `lib/client.js`) is a library that does not boot DSH:
`lib/client.js` has `main(args, home, runMcp)`, and the test [`no-dsh.test.ts`](tests/no-dsh.test.ts) shows loading it resolves no
`@deepseek-ai/*` module (`bootstrap` is imported only when `system bootstrap` runs). The package also has the `bin` that starts it and
the `system-app` row, as a second entry, `@system/cli/row`.

- `src/bin.ts`: the entry, `"bin": { "system": "./lib/bin.js" }` (npm's field; every place that finds the entry reads it, none hardcodes a path).
  `node lib/bin.js` is how it runs, so the built file needs no executable bit. It chooses a Node `>=24.9` (as `nodeChoice` of
  [`@system/install`](../install/README.md) decides), writes the profile and units (`init`), runs `update` and `host --supervise`, starts `dsh --profile system`
  for `doctor` and `host`, and hands every other command to `client.ts`. It imports only `@system/install/service` before the Node choice, so it loads under an older Node;
- `src/row.ts` (`@system/cli/row`): the `system-app` Cordis row, which `packages/bundle/cordis.patch.yml` mounts, and `src/host-program.ts`, the program of `doctor` and `host`
  (it depends on `@system/doctor` and `@system/host-process` by contract only);

- `src/cli.ts`: `buildProgram` over a `HostClient`, `formatTrace`, `exitCode`;
- `src/program.ts`: `newProgram`, the `system` program the app's `doctor` and `host` commands share (`@system/cli/program`);
- `src/remote.ts`: the `HostClient` over the Host's socket, derived from the operation table (one call policy for the CLI and `system mcp`);
- `src/client.ts`: `main` and `openCurrent`; `src/io.ts`: caller, secrets, confirmation and error lines;
- `release prepare` is `prepareRelease` of `@system/install`;
- `buildProgram` takes `Extension`s: commands of a package that depends on this one (`system items` is [`@system/schedule`](../schedule/README.md)'s), which `bin.ts` hands to `main`; `bin.ts` loads that and `@system/mcp-server` by path, since they depend on this package.

It imports the Host through `@system/host` and the contracts of the other packages, never a row's entry (the row is this package's own). Other
packages import `@system/cli/io`, `@system/cli/remote` and `@system/cli/client`. Tests: [tests](tests); the commands through a real Host are the app's smoke tests.
