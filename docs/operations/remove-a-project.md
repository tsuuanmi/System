---
summary: How to take a repository off the Host, what is refused afterwards and what stays
related: ["[[docs/operations/add-a-project]]", "[[docs/operations/coordinator-notes]]"]
---
# Remove a Project

This takes a workspace off the Host and deletes nothing. It changes the Host's settings and restarts the Host, so the operator approves it. In this order:

1. **Its Schedules.** In `cordis.patch.yml`, remove from the `schedule` row each entry whose `project` is this one; write `schedules: []` when none is left. This applies without a restart. An entry of [`reports.yml`](../../packages/reports/README.md#settings) that names the Project can still ask new Questions: remove it once its answers are carried. A Schedule or such a Question left behind is refused at each due time after the restart, with the reason in `system host status`.
2. **Its running Works.** Wait until `system status` shows none of them among `running`, with `running.omitted` at 0. Removing the row does not stop a Work: it goes on with the Check and the destination it was admitted with. While the Project is still listed, ask for the reviews and repairs you want, and post each comment of a research round that failed (`system work publish --work <id>`).
3. **The row.** Delete its entry from `workspaces` of the `work` row and keep the others, since a patch's `config` replaces the whole row config. After the last one write `workspaces: []`: an empty `workspaces:` is refused.
4. **The trial.** [Try the settings](add-a-project.md#3-try-the-settings).
5. **The restart.** [Restart the Host](add-a-project.md#4-restart). Until then it still has the workspace.

It worked when the Host answers `"ready": true` and refuses, for this Project:

- a Work in the repository (`development`, repairs included, `investigate` and `engineering`), unless another entry has the same path;
- a Work with `project` set to it, a review of one of its Works, and posting the comment of one of its research rounds, unless another entry takes its name.

What stays:

- The Works and their Artifacts. `work show` and `research list` still give them, and `work publish` still retries the pull request of a `development` Work or the comment for a review.
- `projects/<name>/` in the Host home, with the notes, the Memory and the Questions. `status` still shows what its notes ask of the operator and its `TODO.yml`, where an item with a pull request can show `unknown`. A workspace added again under the same name uses the directory again.
