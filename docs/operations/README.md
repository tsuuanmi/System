---
related: [governance/documentation]
---

# Operations

Operator checklists for running, observing and recovering System. Apart from the
setup guide, the guides to another machine, to other devices, to signing in and to reopening Remote Control, the analysis
Check and the project notes, these describe the intended operating contract, not a shipped install.
Publish provider commands, service units and release-specific troubleshooting only
when they are supported and tested.

- [Set up a development workspace](setup.md): install the toolchain, run the
  Check, boot a Host from a checkout and carry one Work through it. This one is tested.
- [Add another machine](add-a-machine.md): give the Host's machine a tested SSH
  connection to another Linux machine or Mac, and take it back.
- [Sign in an Account](sign-in-an-account.md): add an Account or sign one in again,
  step by step, for every kind of login.
- [Reopen Remote Control](reopen-remote-control.md): move every project's
  `claude remote-control` server to the installed Claude Code with one command.
- [Use System through a client](work-and-clients.md): submit or reopen Work,
  follow evidence and hand off safely.
- [Keep a project's notes](coordinator-notes.md): what a Coordinator of any product reads
  first and writes as the work moves, and how to begin in a project.
- [Reach a Host from other devices](other-devices.md): Tailscale on an own or a shared
  machine, the keys, taking a device away and a check that nothing is open to others.
- [Run an analysis again as a Check](check-an-analysis.md): a project's Work passes only
  when the Host's own run of its analysis gives the recorded outputs.
- [Choose an execution environment](execution-and-portability.md): place Work on
  eligible Workers, connect Machines and prove transport and storage readiness.
- [Recover Work or change a release](recovery-and-releases.md): reconcile
  interrupted operations, protect the store and verify a release or rollback.

See [documentation policy](../governance/documentation.md) for changes to these
runbooks.
