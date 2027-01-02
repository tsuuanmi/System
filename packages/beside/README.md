---
summary: Keeps the process of a row running beside the Host, with its address in the tailnet and its lines in the log
---
# beside

What the rows [`ui`](../ui/README.md) and [`mcp`](../mcp/README.md) share: each runs a process beside the Host, and can give it an address inside your tailnet.

## How it works

1. A row checks its config at the mount, with `serveConfig` for `serve`, and gives `provideBeside` what starts its process. The Host calls `start` of the service once it serves.
2. The process prints its address on 127.0.0.1 as its first line. With `serve`, `tailscale serve` then runs for it, under a guard.
3. A process or a command that ends by itself is started again. A change of the row ends both.

## Contract

- Nothing starts at the mount, so `host check` starts no process.
- When the row ends a process that runs, it waits until the process is gone. One that does not answer SIGTERM is killed after 2 seconds.
- The command ends when the process ends, and with the Host, also a killed one, but for [what can leave it serving](docs/address-and-log.md#the-address).
- The process runs under a [path](docs/address-and-log.md#the-path) only when it has `serve`. To answer under that path alone is the part of the process.
- What the command prints, and what the process says of a fault while it runs, is logged [without the emails and the path](docs/address-and-log.md#the-log).

## Find what you need

| You want to | Read |
| --- | --- |
| Know when the address is served, read the log of a row, or see who can learn the path | [The address, the log and the path](docs/address-and-log.md) |
