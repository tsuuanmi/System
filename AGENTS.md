# Agent instructions

1. Read [README.md](README.md) and follow the [documentation router](docs/README.md).
2. Read the [local profile](docs/governance/documentation.md) and the governing document; use `python3 scripts/docs.py trace <path-or-ID>` to find connected docs.
3. When source exists, read its nearest README, implementation and tests. Distinguish current evidence from design intent and historical v1 behavior.

Keep one canonical home per fact. Update it with behavior changes, link related docs, and never hand-edit generated blocks. Research and proposals do not establish requirements. Add a documentation area or ID prefix only with real content. Report what was verified and what was not.

For unfamiliar or complex features, research existing open-source projects on GitHub before implementing. Compare their approaches, architecture, licenses, and trade-offs. Choose the most suitable solution for the current project instead of reinventing the wheel.

Before opening or updating a PR, run the checks in the [bootstrap guide](docs/governance/bootstrap.md#check-a-change).
