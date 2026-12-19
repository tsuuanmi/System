---
id: RES-0011
type: research
status: active
date: 2026-12-19
summary: Reuse Claude Projects and Code without duplicating coordination, Work evidence or authority.
related: [RES-0008, RES-0009, architecture/system-architecture, operations/work-and-clients]
---

# Claude Projects and Claude Code Evaluation

**Recommendation:** Use Claude Projects for conversation, steering and threads,
and Claude Code as a caller or a replaceable Worker. Start with one approved
local-thread trial through the existing MCP route. Keep Work, Artifacts, Check
evidence and acceptance in System.

**Evidence.** Anthropic's public product documentation was reviewed on
2026-12-19, against the System [baseline](https://github.com/tsuuanmi/System/commit/5cd01684036e34c843f1dd33768b4745d9e2fbe3).
These pages describe supported product behavior; no Project thread, remote
connector or provider was run for this review.

| Surface | What to reuse, and where to stop |
| --- | --- |
| [Claude Projects](https://code.claude.com/docs/en/claude-projects#how-a-project-is-organized) | Reuse the coordinator and threads for intake, steering and project context. A thread or its memory is not a Work, Approval or Verdict. Cloud threads do not load repo-local `.mcp.json` servers. Do not duplicate Projects inside the Host. |
| [Local Project thread](https://code.claude.com/docs/en/claude-projects#run-a-thread-on-your-own-computer) and [Remote Control](https://code.claude.com/docs/en/remote-control#connection-and-security) | The local thread uses the machine's files and tool configuration, including MCP, and gets Project instructions but not Project memory files. The machine must stay available. Local execution does not mean local-only transcript handling. Test the local path before enabling any broader data scope. |
| [Claude Code CLI](https://code.claude.com/docs/en/headless) and [remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) | Reuse the documented CLI for Worker execution and structured output. The existing [System MCP adapter](../../packages/mcp/README.md) is local stdio to a Host socket, not a cloud connector. A scoped, authenticated remote adapter is a separate proposal, not a reason to expose the Host socket. |
| [Server-side MCP Tasks](https://code.claude.com/docs/en/mcp#mcp-tasks-that-run-on-the-server) and [cloud support](https://code.claude.com/docs/en/mcp#mcp-tasks-in-cloud-sessions-and-claudeai-chats) | Keep typed submission and readback first. If Tasks are later qualified, project the same Work with negotiated support. Test cancel, disconnect and readback separately; a cancellation request is not proof that execution stopped. |

**Terms and trade-off.** This is product integration through documented
surfaces, not an upstream code port; it grants no rights to copy product code
or hosted services. Use authentication methods permitted by the
[provider's terms](https://code.claude.com/docs/en/legal-and-compliance).
A managed caller saves UI and coordination work but adds availability and
data-handling dependencies. A caller can be replaced without moving the ledger.

## First proof

In an approved disposable fixture, connect a local Project thread to the
existing System MCP adapter. Submit one small Work. Close the caller and
continue from a fresh caller that knows only the Work ID: require the same
Artifact IDs, exact checked commit, and separate acceptance state. Then lose a
submission reply in a fixture and require a retry with the same key to return
the same receipt without another Attempt. Host restart, cloud connector
discovery and approved cross-device access are separate tests, not inferred
from caller reconnect. Record client surface, data scope and what was not
available; use no private data.
