---
summary: Which rows a Host mounts, what each is for, and what it does without settings
covers: [packages/host/cordis.yml]
related: ["[[docs/architecture/component-boundaries]]", "[[packages/host/docs/settings]]"]
---
# The Profile

Part of [host](../README.md). Code: `cordis.yml`, a plain Cordis configuration file. A row is there because a System package uses it, and arrives and goes with that package. One that is off by decision stays, disabled ([ADR-0009](../../../docs/decisions/ADR-0009-development-phase.md)). Only the plugins it names are installed. [Component Boundaries](../../../docs/architecture/component-boundaries.md#profile-and-the-development-phase) decides which rows are enabled.

| Row | Plugin | Used for |
| --- | --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | DSH storage on SQLite | The store, `state.sqlite` |
| `attachment-local` | DSH attachments | The bytes of Artifacts, by their content |
| `subprocess` | DSH subprocess | Starting and supervising Worker and Check processes |
| `sandbox` | DSH local Sandbox | **Disabled**. Enabling it is one setting |
| `credentials` | DSH local credentials | The tokens of the Accounts, by name, in `.credentials.yaml` |
| `artifacts` | [`@system/artifacts`](../../artifacts/README.md) | The Artifact store |
| `work` | [`@system/work`](../../work/README.md) | The Work Controller and its ledger. No workspace by default |
| `research` | [`@system/research`](../../research/README.md) | Research results, findings and insights. Removes raw text only once the operator allows it |
| `claude-code` | [`@system/runtime/claude-code`](../../runtime/README.md) | The Claude Code Workers |
| `codex` | [`@system/runtime/codex`](../../runtime/README.md) | One Codex Worker for each listed Account. None without: it never uses your own login |
| `gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website`, `muse-website` | [`@system/website/<site>`](../../website/README.md) | Text steps through that website, one Worker for each listed Account. None without |
| `checks` | [`@system/verification/checks`](../../verification/README.md) | The Check runner |
| `verifiers` | [`@system/verification`](../../verification/README.md) | The Workers for citations and engineering cases |
| `schedule` | [`@system/schedule`](../../schedule/README.md) | Fires the Schedules in the settings. `schedules: []` by default |
| `evolution` | [`@system/evolution`](../../evolution/README.md) | Carries a finding through its check and its change. Mounted, with `on: false` by default |
| `machines` | `@system/host/machines` | The [other machines](other-machines.md) that may submit Works with an SSH key. None by default |
| `ui` | [`@system/ui/row`](../../ui/README.md#the-row-of-the-host) | The dashboard, a process beside the Host. None without `allow` and a `port` or `serve` |
| `mcp` | [`@system/mcp/row`](../../mcp/README.md#over-http) | The MCP tools for other devices of the tailnet, a process beside the Host. None without `devices` |
