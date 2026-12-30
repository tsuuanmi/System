---
summary: What a config of the row mcp that does not fit does to a Host
covers: [packages/mcp/src/row.ts, packages/mcp/src/http.ts, packages/mcp/bin/http.ts]
---
# Serve devices over HTTP

**A Host does not boot with a config of the row `mcp` that does not fit.** A running Host keeps the server it has, [refuses each request made for a machine](../../host/docs/other-machines.md) and says why in `host.status`.
