# @system/app tests

Unit tests run with `node --test` (Node 24 strips the types). They use fake
hosts only; the booted profile is covered by the [smoke test](../smoke/README.md).

- `service.test.ts`: the pure decisions of `bin/system`: the Node choice, the
  unit text and when init installs it, and the supervisor loop (restarts
  only on exit 75);
