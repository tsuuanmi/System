---
summary: How to run the command from a timer, what a run says, what it costs, and what private text it can carry
covers: [packages/reports/bin/reports.ts]
related: ["[[packages/reports/README]]", "[[docs/operations/recovery-and-releases]]"]
---
# Run it

Part of [reports](../README.md). Code: `bin/reports.ts`.

```sh
node ~/.system/current/packages/reports/bin/reports.ts
```

It needs a serving Host in `SYSTEM_HOME` (default `~/.system`), and `gh` on the `PATH`, signed in to an account that may write to the repositories.

## From a systemd user timer

Write the two units, with the `PATH` that finds `node` and `gh` on your machine:

```ini
# ~/.config/systemd/user/system-reports.service
[Service]
Type=oneshot
Environment=PATH=/path/to/node/bin:/path/to/gh/bin:/usr/bin:/bin
ExecStart=/path/to/node/bin/node %h/.system/current/packages/reports/bin/reports.ts

# ~/.config/systemd/user/system-reports.timer
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
```

Then run `systemctl --user daemon-reload` and `systemctl --user enable --now system-reports.timer`. Failures are in `journalctl --user -u system-reports`. systemd starts no second run while one is still going.

## What a run says

One line for each Question asked and each pull request written. On stderr one line for each failure, each [failed Question](ask-a-question.md#asked-once) and each [result that is not written](match-a-result.md#why-a-result-is-not-written); the exit status is then 1. A Host that does not answer ends the run.

Two runs at once do no harm: GitHub refuses the later move of a branch, that run says so, and the next one does the rest.

## What it costs

Run the timer less often when there are many Works or pull requests:

- Each run opens every `research` Work of the Projects in its settings. The Host asks GitHub about each of those that has a pull request, such as a round.
- It lists the pull requests of each repository, 100 a call.
- A Topic whose Questions all rest, or whose result has [no title any more](match-a-result.md#when-a-title-is-gone), costs GitHub as many calls as any other while the Host holds a result of it.

A Host whose `work.list` names no Workflow is refused, because what was asked is then not known.

## Private text in a result

**The command does not look for credentials, or for anything else that is private, in what it carries.** A token, a line of the Project's Memory, which goes with each Question, or a path of the machine in a result goes into the private repository and stays in its history.
