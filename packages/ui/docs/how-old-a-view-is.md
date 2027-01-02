---
summary: How old what the dashboard shows can be, and which read asks the git host
covers: [packages/ui/src/runs.ts, packages/ui/src/page/script/events.js, packages/ui/src/page/script/read.js, packages/ui/src/server.ts]
---
# How old a view is

The server reads the view only when it is asked for it, or every 5 minutes while a stored login waits for the word of the Host. It does so in two ways:

| Read | Asks | The page asks for it | A view says when, in `view.json` |
| --- | --- | --- | --- |
| Whole | Every operation of the view, and through some the git host | Every 5 minutes while it is seen, when it opens, when it is seen again after 15 seconds, and by the round arrow | `at` |
| Short | `work.list` alone, which the Host answers by itself | Every minute while it is seen, with `?runs` | `runsAt` |

- **A short read is laid over the last whole one.** It says which Works run, at which step and since when, and that one waits of which nothing runs. All else, such as the state of a pull request or the column of a task, is that of the whole read. A Work that began since is a task of its own until the next whole read finds the task it is for.
- **An ask without `?runs`** begins a whole read when the last is 4.5 minutes old, and before that a short one when what runs was read 45 seconds ago: an ask of the page can come a little early. An ask with it begins no whole read, unless there is no view yet.
- **Of two reads at one time** the one that began later says what runs.
- **A short read that fails** changes nothing in the view, which then has the reason as `runsFailed` until a later read is good. It is tried again by the first ask after 45 seconds. The page does not show the reason.
- **A Host whose `work.list` does not say the step** is read too: a Work then has the step of the last whole read.
