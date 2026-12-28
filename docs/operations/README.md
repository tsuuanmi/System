---
summary: Which guide to read for a task on a machine
related: [governance/documentation]
---

# Operations

Guides for setting up, running, observing and recovering System.
Two are drafts, as their `status` says: [Use System through a client](work-and-clients.md) and
[Recover Work or change a release](recovery-and-releases.md) describe the intended operating
contract, not steps that have all been tried.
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
- [Use System through a client](work-and-clients.md): submit or reopen Work,
  follow evidence and hand off safely.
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
- [Recover Work or change a release](recovery-and-releases.md): reconcile
  interrupted operations, protect the store and verify a release or rollback.

See [documentation policy](../governance/documentation.md) for changes to these
runbooks.
