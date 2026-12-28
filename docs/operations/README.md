---
summary: Which guide to read for a task on a machine
related: [governance/documentation]
---

# Operations

Guides for setting up, running, observing and recovering System.
[Use System through a client](work-and-clients.md), [Recover Work or change a release](recovery-and-releases.md)
and the pages under them describe the intended operating contract, not steps that have all been tried.
Publish provider commands, service units and release-specific troubleshooting only
when they are supported and tested.

- [Set up a development workspace](setup.md): install the toolchain, run the
  Check, boot a Host from a checkout and carry one Work through it. This one is tested.
- [Add another machine](add-a-machine.md): give the Host's machine a tested SSH
  connection to another Linux machine or Mac, and take it back.
- [Sign in an Account](sign-in-an-account.md): add an Account or sign one in again,
  step by step, for every kind of login, and renew your own Claude Code login.
- [Reopen Remote Control](reopen-remote-control.md): move every project's
  `claude remote-control` server to the installed Claude Code with one command, or open a
  new project directory with a server of its own.
- [Use System through a client](work-and-clients.md): the way of a Work to `dev`, with the merge
  rule: prove, review, publish, merge and record an operator's answer.
  - [Before you submit](before-you-submit.md): what must be there, and what to do when it is not.
  - [Write a Task](write-a-task.md): the rules for one a Worker can meet, and the fields of each Workflow.
  - [Submit and follow a Work](submit-and-follow.md): the key, the wait, a late answer, a replay.
  - [Cancel a Work](cancel-a-work.md): what ends, and what stays.
  - [Reopen a Work](reopen-a-work.md): act by its record, hand over and take over.
  - [After a failure](after-a-failure.md): find the cause, and go on from the change a Worker left.
  - [Ask for research](ask-for-research.md): the web, a repository, a report to check, results to sort.
  - [Read a citation check](read-a-citation-check.md): what to do with each quotation.
  - [Follow research on a round](follow-a-round.md): results on one pull request a Topic.
  - [Judge a running system](judge-a-running-system.md): whether it keeps the limits of a case.
  - [Read the work report](read-the-work-report.md): what the Works of a period did and cost.
- [Keep a project's notes](coordinator-notes.md): what a Coordinator of any product reads
  first and writes as the work moves, and how to begin in a project.
- [Reach a Host from other devices](other-devices.md): the two roles of a machine, Tailscale on
  an own or a shared machine, tokens and keys, asking a machine that holds private data, taking a device away and a
  check that nothing is open to others.
- [Use System's MCP tools from a device of your tailnet](mcp-over-tailnet.md): the way for a
  device to read and to give work, at an HTTPS address with a token for each device, the three
  clients, and what to do when it fails.
- [Turn research results into short notes](research-notes.md): a loop on a timer that writes one
  note a Topic for a person and keeps its Questions up to date; what it may do by itself.
- [Run an analysis again as a Check](check-an-analysis.md): a project's Work passes only
  when the Host's own run of its analysis gives the recorded outputs.
- [Try a new environment](execution-and-portability.md#try-a-new-environment): prove it with
  made-up input before real material goes there, and report what does not work.
- [Schedules](execution-and-portability.md#schedule-as-a-coordinator): declare one, write its
  Questions, read its status and act on each reason.
- [Recover Work or change a release](recovery-and-releases.md): what to do first after an
  interruption, and the steps of a release or rollback.
  - [After a Host stop](after-a-host-stop.md): what becomes of a running Work, and when to submit it again.
  - [Restore a backup](restore-a-backup.md): stop, copy, sign in, start and look.
  - [Move the Host to another machine](move-the-host.md): with its store, and how to give the move up.
  - [Rehearse a release](rehearse-a-release.md): one Work on each Runtime, on a scratch Host.
  - [Open a copy of the store](open-a-copy-of-the-store.md): see that a release reads the Host's records.
  - [Rehearse the way back](rehearse-the-way-back.md): see that the release before reads the new one's.
  - [Remake the store of the previous release](remake-the-previous-store.md): the one that tests open.

See [documentation policy](../governance/documentation.md) for changes to these
runbooks.
