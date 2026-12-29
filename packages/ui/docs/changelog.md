---
summary: What the Changelog of the dashboard tells, and the command that reads it
covers: [packages/ui/src/changelog.ts, packages/ui/src/changelog-read.ts, packages/ui/bin/changelog.ts, packages/ui/src/page/script/changelog.js]
---
# Changelog

Part of [ui](../README.md).

With the setting `changelog` the Host on Home tells what each release changed, in the sentences that [pull requests hold for the operator](../../../docs/operations/work-and-clients.md#write-a-task). This command reads them:

```sh
node packages/ui/bin/changelog.ts [--limit <seconds>] <owner/name>
```

It needs `gh`, signed in to an account that may read the repository, and only reads. It ends within 120 seconds, or those of `--limit`. It prints one JSON line. With `ok` true that holds:

| Key | Holds |
| --- | --- |
| `next` | What was merged into `dev` after the last release: `lines` and `inside` |
| `releases` | The last five releases, newest first, each with its `number`, `commit`, `time`, `lines` and `inside` |
| `older` | How many came before those |
| `unread` | How many commits of `dev` told of have no pull request that was read |

`lines` has the pull requests with a line `Changelog: <sentence>`, `inside` those without. A release is a move of `main`. At most the 1000 closed pull requests changed last are read. A failure gives `ok` false with a `reason`, and exit status 1.
