---
id: ADR-0043
type: decision
status: accepted
date: 2026-12-11
summary: "A repository on any git host can use System: `git.publish` records a pull request on GitHub only, and a remote off GitHub is pushed and merged over git alone; `system bootstrap check` asks only for a remote."
related: [ADR-0004, ADR-0008]
---

# Publishing needs no forge

Settled by the operator on 2026-12-11: the repository `mtdna_raw` is on Bitbucket Cloud, and System should not
require GitHub where it does not need it.

## Context

[ADR-0004](ADR-0004-mvp-0-operating-decisions.md) decision 10 was written when every subject repository was on
GitHub: System pushes `system/<work>` and opens a pull request. Since
[ADR-0008](ADR-0008-dev-integration-branch.md) System merges itself, with `git merge-tree` and a push under a
lease, and checks run on its own verifier, not on GitHub's CI. The pull request is only a record. Yet
`system bootstrap check` failed any remote not on github.com, and `git.publish` could not run without a GitHub
repository slug, so a repository on GitLab or Bitbucket could not be used at all.

## Decision

1. **The forge is read from the remote.** GitHub is the forge when the effects row sets `repository` or the
   remote's URL is on github.com. Any other remote has no forge. No new key: the URL already says it.
2. **No forge, git alone.** `git.publish` pushes the branch and the merge queue merges exactly as before. It
   opens and reads no pull request, `ready` marks nothing, reconcile reads the branch (or, with `merge`, the
   base), and the outcome's detail carries `forge: none` in place of `pullRequest`.
3. **The GitHub token goes only to GitHub.** With no forge, git authenticates with the machine's own SSH key or
   credential helper.
4. **Bootstrap asks for a remote, not a host.** The `origin` item of `system bootstrap check` fails only when the
   remote is missing.

## Considered

- **A forge port with GitLab and Bitbucket adapters now.** Each would open a pull request through its own API
  and needs a token. Deferred until a repository needs the record; nothing System decides reads it.
- **A `forge` key in `.system/repository.yaml`.** Not needed while the URL decides, and the previous release
  would refuse the key.
- **Standards considered:** git's `request-pull` (text only, no record on the host); there is no common pull
  request API across GitHub, GitLab and Bitbucket.

## Consequences

- A repository on GitLab, Bitbucket or any other git host can be bootstrapped and its Works merged into the
  integration branch. The operator reviews the change on the integration branch, not in a pull request.
- `system release` still prints a `gh pr create` hint; the operator opens that pull request on their own host.
