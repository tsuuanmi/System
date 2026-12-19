---
id: RES-0004
type: research
status: active
summary: "Evaluate standard interfaces without transferring System authority."
related: [ADR-0001, ADR-0004, ADR-0008]
---

# Protocol and Package Boundaries

## Question

Which standard interfaces reduce adapter work without owning Work, evidence or permissions?

## Approach

| Boundary | Candidate and evidence needed |
| --- | --- |
| Composition | Require explicit required and optional capabilities, initialization and disposal ownership. Simulate failed close and a missing optional service. Neither may turn held Work into accepted Work. |
| Caller | Use the [MCP specification](https://modelcontextprotocol.io/specification/) and [official SDKs](https://modelcontextprotocol.io/docs/sdk) for the versions clients actually negotiate. Test schema, unsupported calls, cancellation and reconnect. |
| Worker | Compare a supported CLI or SDK with [Agent Client Protocol](https://agentclientprotocol.com/protocol/v1/overview) only for a concrete capability gap. Test structured output, cancellation and usage; leave unsupported fields unknown. |
| Observability and isolation | Evaluate [OpenTelemetry GenAI conventions](https://github.com/open-telemetry/semantic-conventions-genai) for redacted observations. A trace is not a Verdict. Test isolation independently for each supported environment. |

## Evaluation

Change one seam at a time and pin client, runtime and capabilities. Compare unsupported and failing cases against the happy path. A passing fixture does not establish full conformance, client parity or confinement elsewhere.
