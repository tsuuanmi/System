---
summary: What the row mcp runs for the devices of the tailnet, when it changes, and what a request over HTTP gets
covers: [packages/mcp/src/row.ts, packages/mcp/src/http.ts, packages/mcp/bin/http.ts]
related: ["[[docs/operations/mcp-over-tailnet]]", "[[packages/ui/README]]", "[[packages/host/README]]"]
---
# Serve devices over HTTP

Part of [mcp](../README.md). Code: `src/row.ts`, `src/http.ts`, `bin/http.ts`. The row `mcp` of the [Profile](../../host/README.md#rows) serves the read-only and the submit [mode](connect-a-client.md#modes) to other devices of the tailnet, by [its settings](../README.md#settings). The steps, and [who can reach the address](../../../docs/operations/mcp-over-tailnet.md#what-is-left-open), are in [the guide](../../../docs/operations/mcp-over-tailnet.md).

## The process

1. The Host checks the config when it mounts the row. `host check` starts nothing.
2. Once the Host serves, the row starts `bin/http.ts` on a free port of 127.0.0.1. It gives it `SYSTEM_HOME`, the Host's `TZ`, a new random path and the entries, all by the environment.
3. The row runs `tailscale serve` for it, which gives it the address. The log says `mcp: the server …` and `mcp: the address …`.

Both are started again and ended as [the dashboard's page](../../ui/README.md#the-row-of-the-host) and [its address](../../ui/README.md#the-address-of-the-row) are.

| You change | Then |
| --- | --- |
| The config, on a running Host | The process ends and another starts, under a new path. Clients keep their address |
| `disabled: true` on the row | The process ends at once, although `pendingRestart` names the row |
| The config to one that does not fit, or with an unknown setting | A Host does not boot with it. A running Host keeps the server it has, [refuses each request made for a machine](../../host/README.md#other-machines) and says why in `host.status`, without a value of the config |

## A request

| It | Gets |
| --- | --- |
| Is outside the path | 403 |
| Has no token of an entry, or comes past that entry's last day | 401 |
| Has a body over 4 MiB | 413, from the SDK |
| Is accepted | The tools of the entry's mode. With `submit` the Host is asked under the entry's name |

The answers 403 and 401 are given before the body is read and are empty. The SHA-256 of the token is compared with that of every entry, in constant time.

Each accepted request gets a server of its own, by `createMcpHandler` of the SDK. So clients of the 2025 handshake are served without a session.
