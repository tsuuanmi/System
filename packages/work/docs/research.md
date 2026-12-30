---
summary: How the result of a research round is posted on a pull request
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml]
related: ["[[packages/work/docs/workflows]]"]
---
# Research

A `research` Task with `round` has its result posted on that pull request.

The comment begins with `System Host: research Work <id>`, by which the Host finds it again, so none is posted twice. Paths under the home or the temporary directory and whole lines of the Memory [are replaced](pull-request-text.md#paths-and-the-memory), a [login value](publish.md#what-refuses-it) refuses it, and it notifies nobody. When the pull request is not open the publication is `failed`; `work.publish` tries again.
