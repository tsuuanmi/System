# Agent instructions

1. Start at [README.md](README.md), then follow the [docs router](docs/README.md).
2. Read the [local documentation profile](docs/governance/documentation.md) and the governing document.
3. Run `python3 scripts/docs.py trace <path-or-ID>` before modifying an existing documented area.
4. When source exists, inspect its owning README, implementation and tests.

Keep one canonical home per fact. Record current behavior with the change; proposals and research
are not product authority. Do not hand-edit generated sections. Add areas or ID prefixes only when
there is real content.

For unfamiliar or complex features, research existing open-source projects on GitHub before implementing. Compare their approaches, architecture, licenses, and trade-offs. Choose the most suitable solution for the current project instead of reinventing the wheel.

Before opening or updating a PR, run the checks in the [bootstrap guide](docs/governance/bootstrap.md#check-a-change).
