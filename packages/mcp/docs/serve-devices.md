---
summary: What the row mcp runs for the devices of the tailnet, when it changes, and what a request over HTTP gets
covers: [packages/mcp/src/row.ts, packages/mcp/src/http.ts, packages/mcp/bin/http.ts]
related: ["[[docs/operations/mcp-over-tailnet]]", "[[packages/ui/README]]", "[[packages/host/README]]"]
---
# Serve devices over HTTP

Part of [mcp](../README.md). The row `mcp` serves the read-only and the submit [mode](connect-a-client.md#modes) to other devices of the tailnet, by [its settings](../README.md#settings). [The steps](../../../docs/operations/mcp-over-tailnet.md); [who can reach the address](../../../docs/operations/device-access.md#what-is-left-open).

Once the Host serves, the row starts `bin/http.ts` on a free port of 127.0.0.1, under a random path, and runs `tailscale serve`, which gives it the address. Both are kept running as [the dashboard's](../../ui/README.md#settings) are.

| You change | Then |
| --- | --- |
| The config, on a running Host | The process ends and another starts. Clients keep their address |
| `disabled: true` on the row | The process ends at once, although `pendingRestart` names the row |
| The config to one that does not fit | **A Host does not boot with it.** A running Host keeps the server it has, [refuses each request made for a machine](../../host/docs/other-machines.md) and says why in `host.status` |

| A request | Gets |
| --- | --- |
| Outside the path | 403 |
| Without a token of an entry, or past that entry's last day | 401, before its body is read |
| With a body over 4 MiB | 413 |
| Accepted | The tools of the entry's mode. With `submit` the Host is asked under the entry's name |
