# @system/mcp-server

`system mcp` ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)): a stdio MCP server that is a
client of the [Host](../host/README.md), and the front that keeps a session alive across `system update`. A library with no Cordis entry
and no DSH boot; the behaviour (tools, resources, instructions, recovery on newer code) is in the [`system mcp` row of the app's command table](../app/README.md).

- `src/mcp.ts`: `runMcp`, `tools`, `INSTRUCTIONS`; it uses the Host client of [`@system/host`](../host/README.md) (`@system/host/client`) and the Workflow files of `@system/work/workflow-files`;
- `bin/mcp-front.mjs`: the front. It imports no release code but `releaseEntry` of the app's `bin/service.mjs` (Item split-7 moves that);
  `bin.ts` of [`@system/cli`](../cli/README.md) imports `runMcp` and the front (`@system/mcp-server/front`) by name; this package does not depend on the CLI.

Tests: [tests](tests) (`mcp.test.ts`, `workers-mcp-quota.test.ts`; the tool-schema parity with the CLI's commands is `mcp-schema.test.ts` of the CLI); the front through a real Host is `packages/test/smoke/mcp-front.test.ts`.
