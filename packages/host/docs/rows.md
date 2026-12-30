---
summary: Which package uses each row of the Profile
covers: [packages/host/cordis.yml]
related: ["[[docs/architecture/component-boundaries]]"]
---
# The Profile

Part of [host](../README.md). A row of [`cordis.yml`](../cordis.yml) named `@system/...` is used by the package it names. The others:

| Row | Used for |
| --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | The store |
| `attachment-local` | The bytes of the [Artifacts](../../artifacts/README.md) |
| `subprocess` | Worker and Check processes |
| `sandbox` | DSH's local Sandbox. **Disabled** |
| `credentials` | The tokens of the Accounts, by name |
