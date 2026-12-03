# @system/host-protocol source

- [index.ts](index.ts): the socket server and client, and the table type;
- [operations.ts](operations.ts): the rows of the Work operations, over `Services`;
- [client.ts](client.ts): `@system/host-protocol/client`, the Host client the CLI, `system mcp` and `system items` call by (`hostClient`, `openCurrent`, `caller`, `explain`);
- [work-report.ts](work-report.ts), [workers-view.ts](workers-view.ts), [lookup.ts](lookup.ts): the handlers of `work.report` and `workers.list`, and the Work lookup, that the table calls;
- [socket.ts](socket.ts): `@system/host-protocol/socket`, where a home's Host listens (`socketPath`, `operatorSocketPath`: the operator's socket is in a directory of mode 0700 that no sandbox binds); [process.ts](process.ts) re-exports them for the previous release's updater (N-1, removed in the release after this one). The server side, `serveHost`, is in [`@system/host-server`](../../host-server/src/README.md);

See the [package README](../README.md) for the protocol.
