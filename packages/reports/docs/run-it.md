---
summary: How to run the command from a timer, and what private text it can carry
covers: [packages/reports/bin/reports.ts]
---
# Run it

```sh
node ~/.system/current/packages/reports/bin/reports.ts
```

It needs a serving Host in `SYSTEM_HOME` (default `~/.system`), and `gh` on the `PATH`, signed in to an account that may write to the repositories.

## Private text in a result

**The command does not look for credentials, or for anything else that is private, in what it carries.** A token, a line of the Project's Memory, which [some Workers](../../../docs/operations/add-a-project.md#give-it-its-memory) of a Question get, or a path of the machine in a result goes into the private repository and stays in its history.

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

Then run `systemctl --user daemon-reload` and `systemctl --user enable --now system-reports.timer`. Failures are in `journalctl --user -u system-reports`.

The exit status is 1 when stderr names a failure, a failed Question or a [result that is not written](ask-a-question.md#why-a-result-is-not-written). Two runs at once do no harm. Each run opens every `research` Work of its Projects: run the timer less often when there are many.
