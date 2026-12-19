---
id: RES-0004
type: research
status: concluded
date: 2026-12-16
summary: Reuse standard protocol and framework support without moving Work ownership out of System
related: [ADR-0001, ADR-0004]
---

# Protocols and package boundaries

This records a historical DSH/Cordis, MCP and ACP audit. The repository rebuilt after that audit is not certified by it.

| Boundary | Finding from System v1 | Keep or test next |
| --- | --- | --- |
| Host framework / plugin | Most DSH/Cordis seams were already reused. Audits first counted 40 inter-package value imports; later fixes removed 15 service casts and handled a rejecting storage close ([PR #1397](https://github.com/tsuuanmi/system-version-1/pull/1397), [PR #1399](https://github.com/tsuuanmi/system-version-1/pull/1399)). | Declare required and optional service ownership, scope injection and disposal. Test that an unload failure cannot turn a held Work into success. Do not move product authority into a convenience plugin. |
| MCP client / Host | The audited hand-written Tasks extension projected the Host Work ID; SDK 2.5.0 did not supply its Tasks runtime. Cancelled-Work recovery was covered in [PR #1400](https://github.com/tsuuanmi/system-version-1/pull/1400); unnegotiated task-subscription error handling was tightened in [PR #1402](https://github.com/tsuuanmi/system-version-1/pull/1402). | Use the official SDK for supported surfaces. Negotiate features, verify method/schema/cancellation and reconnect on supported clients, and keep the Host's dispatch authorization. Test an existing Work across a restart; a passing cancelled-Work case is not proof for all task states or subscription delivery. |
| Worker / provider | DSH-headless and ACP paths did not preserve required token counters or structured results in the historical comparison. Standard protocol support did not imply adapter equivalence. | Keep official CLI contracts where they already satisfy needs. An ACP pilot needs one named capability gap, evidence of complete and bounded output, and no silent alternate path. |
| Telemetry / execution isolation | Observed sandbox support on one Linux machine was not a portability or network-safety claim. | Treat [OpenTelemetry GenAI conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/) as a candidate for redacted observations. Require real child-process isolation under the requested policy; unsupported capability is explicit and does not justify bypass. |

No full MCP compliance, tested interoperability across all clients, provider replacement or support on arbitrary machines is claimed. Reopen a seam only for a reproduced failure or concrete unmet user need; prefer a compatibility test and a small patch over another runtime.

## Source snapshots

- [DSH plugin audit](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0021-packages-against-the-dsh-plugin-standard.md#L10-L35)
- [MCP protocol and ownership audit](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0044-mcp-2026-07-28-system-assessment.md#L10-L31)
- [protocol and telemetry research](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0052-protocols-telemetry-and-sandbox.md#L10-L24)
- [DSH/Cordis, MCP and ACP conformance review](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0060-package-and-protocol-conformance.md#L10-L42)
