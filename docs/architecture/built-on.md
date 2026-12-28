---
summary: What each package reuses from others, and what System does not write itself
related: ["[[packages/README]]", "[[docs/requirements/philosophy]]", "[[docs/decisions/ADR-0001-control-plane-boundaries]]"]
---
# What each package is built on

Build less, reuse more ([Philosophy](../requirements/philosophy.md)): each
package is a thin layer over something that already exists and is maintained by
someone else. What System writes itself is in the [package index](../../packages/README.md).

| Package | Built on |
| --- | --- |
| `api` | [zod](https://zod.dev) for schemas, validation and JSON Schema; JSON-RPC 2.0 over a Unix socket of `node:net` |
| `artifacts` | DSH attachments for the bytes, as files in the Host home, and the DSH storage domain for the records, on SQLite; SHA-256 of `node:crypto` |
| `cli` | The operation table of `api`; zod's JSON Schema for flags and help; `yaml` for Task files. No command-line framework |
| `evolution` | Cordis; the DSH storage domain; the Work service and its Workflows; the merge rule of `gate`; `git` and the `gh` command; zod |
| `gate` | The operations of `api`; `git` and its `merge-tree`; the `gh` reader of `reports`; `yaml`; zod |
| `git` | The `git` executable |
| `host` | [Cordis](https://www.npmjs.com/package/@deepseek-ai/cordis) for plugin lifecycle and services; DSH's boot library `dsh-app-boot` for the Profile file, the Loader and patches; DSH's plugins for storage, attachments, subprocesses, credentials and the Sandbox |
| `mcp` | The official MCP SDK, [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk), its `createMcpHandler` on `node:http`; the operation table of `api`; `ui/beside` for its row |
| `merge` | The merge command of `ui`, from its lock to its merge call; the `gate`, `gh` and `git` commands, run as processes. No scheduler: a systemd timer starts it |
| `reports` | The operations of `api`; the `gh` command for the GitHub REST API; `yaml`; zod |
| `research` | The DSH storage domain; `artifacts` for the removal of bytes; `work` for the records and the state of pull requests; zod |
| `runtime` | The Claude Code, Codex and Antigravity CLIs: the agents, their own sandboxes and permission rules, their structured results; the DSH subprocess and credentials services; `git` |
| `schedule` | Cordis; the Work service; `yaml`; on Linux only, `systemd-analyze calendar` for the next elapse, which the row computes itself on macOS |
| `ui` | The operations of `api`; the calendar of `schedule` and its check of an entry; the Task check and Workflow files of `work`; [`yaml`](https://github.com/eemeli/yaml); `node:http`; the official MCP SDK, [`@modelcontextprotocol/client`](https://github.com/modelcontextprotocol/typescript-sdk), for a Host behind a command; for the merge command, the `gh` and `git` commands and the `gate`, run as processes; for what each release brought, the `gh` command, which then only reads; `/proc/net/tcp` of Linux for the user of a connection. No framework, bundler or build step |
| `verification` | [bubblewrap](https://github.com/containers/bubblewrap) for the containment, on macOS `sandbox-exec`; `timeout` of coreutils or, on macOS, a `perl` script; the DSH subprocess service; `git`; the OpenSSH client; `pdftotext` of Poppler for a PDF; `undici`, `net.BlockList` and `html-to-text` for citations; `yaml` and zod |
| `website` | [AGX's MIT HTTP protocol](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) for Gemini and [chat2api's MIT proof-of-work](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) for ChatGPT, ported to TypeScript; DeepSeek's and Kimi's web protocols read from their own traffic; the [muse-cli](https://github.com/nikships/muse-cli) command (MIT) for Muse, run as a process; Node's `fetch` with an `undici` agent; the DSH credentials service; zod (source, revision, license and limits: [Gemini](../../packages/website/docs/gemini.md), [ChatGPT](../../packages/website/docs/chatgpt.md)) |
| `work` | The DSH storage domain; zod; the `yaml` parser, which DSH's boot library also reads the Profile with; `artifacts` and `git`; the OpenSSH client |

The toolchain is reused the same way: Node runs the TypeScript sources, so there is
no build step and no bundler; `node:test` is the test runner; pnpm's catalog holds
each stack version once. DSH is a library of plugins here, not an application
([RES-0010](../research/RES-0010-dsh-0-3-stack-qualification.md)).
