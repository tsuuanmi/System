# @system/host-process tests

Unit tests run with `node --test`.

- `workflow-file.test.ts`: a used Workflow file is read at the input Task's base commit, else beside the Host's code;
- `workers-view.test.ts`: the Workers view over the capability registry;
- `missing-service.test.ts`: `run()` without the `work` row names the missing service.
