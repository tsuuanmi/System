# Workflow prompts

Instruction texts that a Workflow step names with `instructions: { file: prompts/<name>.md }`. The
file is read and pinned in the Work's spec at admission
([composition](../../../docs/architecture/workflow-composition.md)); a later change affects only later Works.

- [implement.md](implement.md) — the instructions of `develop.yaml`'s `implement`. Its procedure beyond the outputs and the Preflight checks is scaffolding (ADR-0044).
- [synthesise.md](synthesise.md) — the instructions of `synthesise.yaml`'s `synthesise`.
