# @system/host source

- [index.ts](index.ts): the socket server and client, and the table type;
- [operations.ts](operations.ts): the rows of the Work operations, over `Services`;
- [client.ts](client.ts): `@system/host/client`, the Host client the CLI, `system mcp` and `system items` call by (`hostClient`, `openCurrent`, `caller`, `explain`);
- [work-report.ts](work-report.ts), [workers-view.ts](workers-view.ts), [lookup.ts](lookup.ts): the handlers of `work.report` and `workers.list`, and the Work lookup, that the table calls;
- [process.ts](process.ts): `serveHost`, the table on `$DSH_HOME/system/host.sock`, and on `operator/host.sock` (mode 0700 directory, made at start) the operator's operations too, for a Host process (stale socket removed, start and stop logged; the timer that notices new code, the upgrade, and the `upgrade.json` handoff);

See the [package README](../README.md) for the protocol.
