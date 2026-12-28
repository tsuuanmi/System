---
summary: What the page Changelog tells of each release, and the command that reads it from GitHub
covers: [packages/ui/src/changelog.ts, packages/ui/src/changelog-read.ts, packages/ui/bin/changelog.ts, packages/ui/src/page/script/changelog.js]
related: ["[[docs/operations/work-and-clients]]", "[[packages/ui/docs/what-it-shows]]"]
---
# Changelog

Part of [ui](../README.md). It tells what changed in System, in the sentences that [pull requests hold for the operator](../../../docs/operations/work-and-clients.md#write-a-task). It is there only with the setting `changelog`, and opens from System.

The page has "Coming next", the release that runs and "Earlier". Changes without a sentence are a fold, and what was not read is counted.

GitHub is read when the page is opened and on the round arrow, else, while the Changelog or System is seen, when the last read began over 5 minutes ago. A read that failed leaves the last answer, with why and from when that is.

## The command

```sh
node packages/ui/bin/changelog.ts [--limit <seconds>] <owner/name>
```

It needs `gh`, signed in to an account that may read the repository, and sends GitHub nothing but reads. It prints one JSON line. With `ok` true, and exit status 0, the line holds:

| Key | Holds |
| --- | --- |
| `next` | What was merged into `dev` after the last release: `lines` and `inside` |
| `releases` | The last five releases, newest first, each with its `number`, `commit`, `time`, `lines` and `inside` |
| `older` | How many releases came before those |
| `unread` | How many commits of `dev` in what is told have no pull request among those read |

`lines` has the pull requests with a sentence (`sentence`, `number`, `url`, `time` of the merge), `inside` those without one (`title`, `number`, `url`), both newest first.

- **A release** is a move of `main`, and a change stands under the first that held it. The first move after `main` was made has the number 1.
- **The sentence** is that of the first line that begins with `Changelog:` and has one; `none` is none. One over 200 characters is cut.
- **What it reads** are at most the 1000 closed pull requests into `dev` that were changed last.
- **A failure** gives `ok` false with a `reason`, and exit status 1. Of what `gh` says only the HTTP or exit status is told, since its words can hold a login or a path. An answer that is cut or of another form is a failure.
- **Time.** All of it ends within 120 seconds, or those of `--limit`. At the limit and on a signal it ends the `gh` that runs; SIGKILL ends nothing.
