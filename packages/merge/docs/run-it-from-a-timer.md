---
summary: Start the merge program from a timer, turn merging on and off, and stop it
covers: [packages/merge/bin/merge.ts]
related: ["[[packages/merge/docs/what-a-run-does]]", "[[docs/operations/setup]]"]
---
# Run it from a timer

Part of [merge](../README.md). Code: `bin/merge.ts`. Neither the Host nor its update installs or starts these. Write the two units by hand, with the `PATH` that finds `node`, `gh` and `git` on your machine:

```ini
# ~/.config/systemd/user/system-merge.service
[Service]
Type=oneshot
TimeoutStartSec=20min
Environment=PATH=/path/to/node/bin:/path/to/gh/bin:/usr/bin:/bin
ExecStart=/path/to/node/bin/node %h/.system/current/packages/merge/bin/merge.ts /path/to/checkout

# ~/.config/systemd/user/system-merge.timer
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
```

Then start it, and read its lines:

```sh
systemctl --user daemon-reload
systemctl --user enable --now system-merge.timer
journalctl --user -u system-merge
```

systemd starts no second run while one still goes.

## Turn merging on and off

**Only the operator turns `--merge` on**, and only on a release whose [gate lists this program](../../gate/docs/listed-files.md#asked): the gate of an older one lets a change of tests only through without a review.

- **On:** add `--merge` before the checkout in `ExecStart`, then `systemctl --user daemon-reload`.
- **Off:** take `--merge` out again and reload. A run that still goes ends as it began.

## Stop the program

The second command is for a run that still goes:

```sh
systemctl --user disable --now system-merge.timer
systemctl --user stop system-merge.service
```

One that is stopped during a merge or a join names the pull request in its last line; look at that one.
