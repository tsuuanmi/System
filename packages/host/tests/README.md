# @system/host tests

Unit tests run with `node --test`.

- `serve.test.ts`: `serveHost` refuses a path that is not a socket and one that is too long, and makes the operator socket's directory mode 0700 (the running process is in [smoke](../../testing/smoke/README.md));
- `workflow-file.test.ts`: a used Workflow file is read at the input Task's base commit, else beside the Host's code;
- `workers-view.test.ts`: the Workers view over the capability registry;
- `missing-service.test.ts`: `run()` without the `work` row names the missing service;
- `unload.test.ts`: disposing the row closes both sockets and releases the lock;
- `previous-release.test.ts`: the N-1 re-exports answer as `@system/host-protocol` does.
