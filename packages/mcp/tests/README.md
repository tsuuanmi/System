# @system/mcp-server tests

Unit tests run with `node --test`; they use fake hosts only (the booted profile is covered by the [smoke tests](../../test/smoke/README.md)).

- `mcp.test.ts`: `system mcp` through the SDK's MCP client, spawned against a Host served in the test process; the resources,
  subscriptions and notices, and that a client that was away reads `work.events` from its cursor and misses nothing;
- `schema.test.ts`: the MCP tools and their annotations come from the operation table that `system schema` prints;
- `workers-mcp-quota.test.ts`: `workers.list` through MCP returns each account quota.
- `front-release.test.ts`: the front of `system mcp` ends the session, naming the release, when `current` declares no `bin` entry.
