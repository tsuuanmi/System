---
summary: Which rows a Host mounts, what each is for, and what it does without settings
covers: [packages/host/cordis.yml]
related: ["[[docs/architecture/component-boundaries]]"]
---
# The Profile

Part of [host](../README.md). A row of `cordis.yml` arrives and goes with the package that uses it. Only the plugins it names are installed. The page on the [Development phase](../../../docs/architecture/development-phase.md) decides which rows are enabled.

| Row | Used for |
| --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | The store |
| `attachment-local`, [`artifacts`](../../artifacts/README.md) | The Artifacts and their bytes |
| `subprocess` | Worker and Check processes |
| `sandbox` | DSH's local Sandbox. **Disabled** |
| `credentials` | The tokens of the Accounts, by name |
| [`work`](../../work/README.md) | The Work Controller and its ledger. No workspace by default |
| [`research`](../../research/README.md) | Research results. Removes raw text only once the operator allows it |
| [`claude-code`](../../runtime/README.md) | Its Workers. Without a listed Account they run on your own login |
| [`codex`](../../runtime/README.md) | A Worker for each listed Account, never your own login |
| [`gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website`, `muse-website`](../../website/README.md) | Text steps through that website, a Worker for each listed Account |
| [`checks`, `verifiers`](../../verification/README.md) | The Check runner, and the Workers for citations and engineering cases |
| [`schedule`](../../schedule/README.md) | Fires the Schedules. None by default |
| [`evolution`](../../evolution/README.md) | Carries a finding through its check and its change. `on: false` by default |
| [`machines`](other-machines.md) | The machines that may submit Works with an SSH key. None by default |
| [`ui`](../../ui/README.md#settings) | The dashboard. None without `allow` and a `port` or `serve` |
| [`mcp`](../../mcp/docs/serve-devices.md) | The MCP tools for other devices. None without `devices` |
