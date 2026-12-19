# System

System's goal is reliable delegation: give an AI a goal and acceptance criteria, step away, then return to the result, the evidence and any decisions that need you. Long-running work should outlast the conversation, device and worker that started it.

**Status:** This repository is a documentation-first reboot. It does not yet ship a System runtime, CLI or MCP endpoint. [System v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/README.md) is the historical implementation, not an install guide for this repository.

## What System should own

- **Caller and coordination:** Start where the operator already works. In v1, Claude Projects was the coordinator and Claude's app was the interface across devices; MCP connected the caller to System. Keep that experience without rebuilding chat, project memory or a second coordinator.
- **Continuity and evidence:** Own the durable [Work record and evidence vocabulary](GLOSSARY.md). Make it easy to reopen the right Work, see what or who it is waiting on, and review the exact Artifact and Verdict.
- **Replaceable execution:** Reuse suitable tools, models and compute. Use only authorized accounts and run sensitive work where data may stay. One eligible worker can complete a whole task; add parallel work only when it earns its complexity.

Engineering, Development and Scientific Research are three ways to judge the outcome, not three execution engines. An integration needs operational evidence, a software change needs behavior checks, and a research finding needs traceable sources and methods. These are priorities, not shipped workflows.

> Build for the best tools of tomorrow, using the best tools available today.

[Documentation](docs/README.md) · [First milestones](PLAN.md) · [Contributing](AGENTS.md)
