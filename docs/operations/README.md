---
summary: Which guide to read for a task on a machine
related: ["[[docs/README]]", "[[docs/governance/documentation]]"]
---

# Operations

Guides for setting up, running, observing and recovering System.
[Use System through a client](work-and-clients.md), [Recover Work or change a release](recovery-and-releases.md)
and the pages under them describe the intended operating contract, not steps that have all been tried.
Publish provider commands, service units and release-specific troubleshooting only
when they are supported and tested.

- [Set up System](setup.md): which page sets up, runs, updates or repairs System on a machine.
  - [Work on System itself](develop.md): the tools of a checkout, its Check, and a Host from it that carries one Work.
  - [Install the Host](install.md): with one command or by hand, also on a machine that others use.
  - [The Host on macOS](install-on-macos.md): load its launchd job, judge the property list, run and change it.
  - [Start, stop and change the Host](run-the-host.md): the systemd unit, and what a restart does to running Works.
  - [Connect a Coordinator](connect-a-coordinator.md): Claude Code and Antigravity, and the links to the skills.
  - [Connect Codex as a Coordinator](connect-codex.md): a profile that keeps the logins from it.
  - [Connect a device with an SSH key](connect-with-an-ssh-key.md): to read or to submit, and how to revoke the key.
  - [Add a Project](add-a-project.md): approve a repository, try the settings, give it its Memory.
  - [Run a Project's Check by hand](prove-a-check.md): before its first Task.
  - [Remove a Project](remove-a-project.md): the order, what is refused afterwards and what stays.
  - [Turn the sandbox on or off](turn-on-the-sandbox.md): the rows, and what a command can then reach.
  - [Add an Account](add-an-account.md): a Claude Code or Codex login, its state, and renewing it.
  - [Add a Muse Account](add-a-muse-account.md): muse-cli and its login.
  - [Send a login to the Host's machine](send-a-login.md): without showing it.
  - [Choose which steps an Account takes](give-an-account-work.md): reviews, brainstorms, reports, research results.
  - [Carry findings through as runs](carry-findings-through.md): turn the `evolution` row on and off.
  - [Open the dashboard](open-the-dashboard.md): turn the page on, add buttons, move it, take it away.
  - [Update and go back](update.md): move the Host to another release, and the other machines after it.
  - [What closes the way back](what-closes-the-way-back.md): records and settings an older release cannot take.
  - [Go back with a backup](go-back-with-a-backup.md): when the older release cannot read the store.
  - [Back up every day](back-up.md): a systemd timer.
  - [Back up a Mac every day](back-up.md#a-job-on-a-mac): a launchd job.
  - [Keep the Host home under version control](keep-the-host-home-in-git.md): settings and notes, and no login.
  - [When something fails](when-something-fails.md): messages and symptoms, and what to do.
- [Add another machine](add-a-machine.md): give the Host's machine a tested SSH
  connection to another Linux machine or Mac, and take it back.
  - [What was tried on another machine and on a Mac](add-a-machine.md#on-a-mac): how far a Host on macOS is proven.
- [Sign in an Account](sign-in-an-account.md): add an Account or sign one in again,
  step by step, for every kind of login, and renew your own Claude Code login.
- [Reopen Remote Control](reopen-remote-control.md): move every project's
  `claude remote-control` server to the installed Claude Code with one command, or open a
  new project directory with a server of its own.
  - [When moving a server fails](reopen-remote-control.md#when-it-ends-with-error): what each `ERROR` line asks of you.
  - [Which servers are moved](reopen-remote-control.md#which-servers-it-does-not-move): what the script finds, and from what record.
  - [Open a new project directory](reopen-remote-control.md#open-a-new-project-directory): with a Remote Control server of its own.
- [Use System through a client](work-and-clients.md): the way of a Work to `dev`, with the merge
  rule: prove, review, publish, merge and record an operator's answer.
  - [Before you submit](before-you-submit.md): what must be there, and what to do when it is not.
  - [Write a Task](write-a-task.md): the rules for one a Worker can meet, and the fields of each Workflow.
  - [Submit and follow a Work](submit-and-follow.md): the key, the wait, a late answer, a replay.
  - [Cancel a Work](cancel-a-work.md): what ends, and what stays.
  - [Reopen a Work](submit-and-follow.md#reopen-a-work): act by its record, hand over and take over.
  - [After a failure](after-a-failure.md): find the cause, and go on from the change a Worker left.
  - [Ask for research](ask-for-research.md): the web, a repository, a report to check, results to sort.
  - [Read a citation check](read-a-citation-check.md): what to do with each quotation.
  - [Follow research on a round](ask-for-research.md#follow-a-round): results on one pull request a Topic.
  - [Judge a running system](judge-a-running-system.md): whether it keeps the limits of a case.
  - [Read the work report](answer-how-system-is-doing.md#read-the-work-report): what the Works of a period did and cost.
- [Keep a project's notes](coordinator-notes.md): what a Coordinator of any product reads
  first and writes as the work moves, and how to begin in a project.
  - [Begin a project's notes](begin-project-notes.md): the directory, the templates and the lines for `AGENTS.md`.
  - [Answer how System is doing](answer-how-system-is-doing.md): what to call, how to read `status`, what to say.
  - [Change the work list](coordinator-notes.md#change-the-list): add, change, move or remove one item.
  - [Clients that read the notes](begin-project-notes.md#clients): how each finds them, and what a thread of a Claude Project may do.
- [Reach a Host from other devices](other-devices.md): the two roles of a machine, and
  the token or key each job needs.
  - [Join your devices with Tailscale](tailscale.md): on an own or a shared machine, and the policy of the network.
  - [Take a device away, and check what is open](check-what-is-open.md): nothing is open to others.
  - [Ask a machine that holds private data](private-data.md): a question without moving the data.
- [Use System's MCP tools from a device of your tailnet](mcp-over-tailnet.md): the way for a
  device to read and to give work, at an HTTPS address with a token for each device, the three
  clients, and what to do when it fails.
  - [Look after the devices](device-access.md): see them, renew a token, take one back.
  - [When a device does not get through](device-access.md#when-a-device-does-not-get-through): what each message means.
  - [Put System's skills on a device](device-access.md#put-systems-skills-on-a-device): link them, keep them at the Host's release, remove them.
- [Turn research results into short notes](research-notes.md): a loop on a timer that writes one
  note a Topic for a person and keeps its Questions up to date; what it may do by itself.
- [Run an analysis again as a Check](check-an-analysis.md): a project's Work passes only
  when the Host's own run of its analysis gives the recorded outputs.
- [Try a new environment](before-you-submit.md#try-a-new-environment): prove it with
  made-up input before real material goes there, and report what does not work.
- [Schedules](execution-and-portability.md#schedule-as-a-coordinator): declare one, write its
  Questions, read its status and act on each reason.
  - [Read a Schedule's status](schedule-status.md): find its answers, and act on each trouble.
- [Recover Work or change a release](recovery-and-releases.md): what to do first after an
  interruption, and the steps of a release or rollback.
  - [After a Host stop](recovery-and-releases.md#after-a-host-stop): what becomes of a running Work, and when to submit it again.
  - [Restore a backup](restore-a-backup.md): stop, copy, sign in, start and look.
  - [Move the Host to another machine](move-the-host.md): with its store, and how to give the move up.
  - [Rehearse a release](rehearse-a-release.md): one Work on each Runtime, on a scratch Host.
  - [Open a copy of the store](open-a-copy-of-the-store.md): see that a release reads the Host's records.
  - [Rehearse the way back](open-a-copy-of-the-store.md#rehearse-the-way-back): see that the release before reads the new one's.
  - [Remake the store of the previous release](remake-the-previous-store.md): the one that tests open.

See [documentation policy](../governance/documentation.md) for changes to these
runbooks.
