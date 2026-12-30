---
summary: Which commit of dev the check tested
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts]
---
# What an answer needs

## The commit of `dev` that `check` tested

A run tests GitHub's [merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) as it was then, also when a finished run is run again. `actions/checkout` writes that merge to the log of the job:

```text
<time>Z HEAD is now at <commit> Merge <head> into <base>
```

To read `<base>` yourself, look only between the first `##[group]Run actions/checkout@<version>` and the next `##[group]Run `: code of the repository writes the later parts and could forge the line.

When the head does not hold the newest `dev` and the log gives no such commit, the answer is `not-yet`. GitHub removes old logs, and `gh` has to know the flag `--allow-escape-sequences`.
