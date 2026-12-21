---
type: operations
status: draft
summary: Qualify Host environments, authorize Accounts and Machines, and schedule without duplicate work.
decided-by: [ADR-0009]
related: [architecture/component-boundaries, governance/documentation]
---

# Execution and portability

A **client device** connects to System, a **Machine** supplies execution
resources, an **Account** is an authorized provider identity, and a **Worker**
executes with declared capabilities. Changing one does not grant access to the
others. The Host is the authority for Work regardless of where the client runs.

## Qualify the environment

1. Check platform prerequisites, writable durable storage, required tools and
   resources. Keep installable code apart from the Work and Artifact stores.
2. Check the transport and its authority boundary. Do not assume every cloud
   environment permits listening sockets, Unix sockets or a user service. MCP
   stdio is a client transport, not a Host lifetime guarantee. Report unsupported
   features rather than relabeling an experiment as a full Host.
3. Use a disposable workspace to prove intake, completion, exact evidence
   readback, restart recovery and denied unauthorized mutations. Report the
   release, platform, transport and which checks were actually exercised.

Dot Cloud and other managed environments need their own qualification. Prove
the transport, durable recovery and execution isolation independently. A working
MCP session does not qualify a managed Host or a candidate Check.

When using the [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase),
keep both the Worker and candidate Check in an approved, non-sensitive workspace
with enforced containment. A CLI write restriction does not hide readable
secrets. Exclude Host and operator credentials, unrelated homes and protected
write access. If the required boundary is not available, use an approved isolated
fixture or do not run the Work.

## Admit execution resources

- Match capability, data locality, authorization, available slots and budget.
  Report unknown quota and account health explicitly. Quota, entitlement or
  connectivity failures are not authority to circumvent provider controls.
- Keep credentials and browser profiles with approved administration; exposed
  inventory is status, not secrets or permission to enroll a device. Test
  unfamiliar runtimes with synthetic inputs before sending real material.
- A disconnected or interrupted Attempt can still be running. Establish the
  attempt's status before reusing its capacity or assuming outputs survive a
  takeover. Do not treat queued Works or open tabs as proof of concurrent progress.

## Schedule as a Coordinator

A schedule is a Coordinator under rules the operator wrote down beforehand: the
[`schedule` client](../../packages/schedule/README.md) submits the next Task of a
declared list through `work.submit`, and the Host has no scheduler. One firing
admits at most one Work, and a firing does nothing while the Work of the firing
before is running. A timer firing is not evidence that Work finished.

**Declare.** Write a declaration (its fields are in the package README) and the
Task files it lists. Put the times in `at`: one systemd calendar expression, such as
`at: daily`, or a non-empty list such as `at: [daily, weekly]`; each expression must
be a non-empty single line. The field is optional for checking and firing, required
for installing the units. It is read at every firing, so a correction takes effect at
the next one. To make the Tasks report to a research round, add
`round: <pull request number>` (a positive whole number) and `project`: the client writes
the round into each Task, so a new round is one changed line. When the questions of one list belong to
several rounds, one a topic, leave `round` out of the declaration and write it in each Task file: the client
passes a Task file's own fields unchanged. It is usage, for `check` and
`fire`, when `round` has no `project`, when a Task file of the list holds `round`, or when
`round` is not a positive whole number. A request in flight keeps its round; the change
reaches the next new firing, and `check` prints the round of the next firing. To start a schedule over, give it a new name: the keys of an old
name still find its old Works.

**Check, then fire.** `system schedule check --file <declaration>` changes nothing
and reads every Task file of the list, so a file that is not a Task is found before the
timer runs. It says which firing comes next, its Task file, whether a submission is pending,
the previous Work with its status, and what a firing would do. With `at`, it also
prints the declared times and whether the units are `declared`, `different` or
`missing`, by reading the files without asking systemd. `system schedule
fire --file <declaration>` makes one firing.

**Units.** Run `system schedule install --file <declaration>`. It checks each
expression with `systemd-analyze calendar`, then writes the service and timer in
`$XDG_CONFIG_HOME/systemd/user` (default `~/.config/systemd/user`). A refused
expression writes nothing. The service runs one firing; the timer uses the declared
times, in order, and persists missed firings. Host home and declaration paths must
not contain whitespace, `%`, `$`, quotes or backslashes.

Install reloads systemd and try-restarts the timer, so an active timer takes the
change. It never enables or starts an inactive timer. First activation is the
operator's act: `systemctl --user enable --now system-schedule-<name>.timer`.
Install's JSON reports the two paths, whether they were written and whether the
timer is active; it gives this enable command when inactive. Change `at` in the
declaration and run install again. An unchanged install writes nothing, only checks
whether the timer is active, and says the units are unchanged. Systemd decides when
the timer elapses; the Host has no scheduler.

To remove a schedule, run `systemctl --user disable --now system-schedule-<name>.timer`,
delete `system-schedule-<name>.service` and `system-schedule-<name>.timer` from the
user unit directory, then run `systemctl --user daemon-reload`.

**Outcomes** (one JSON object on standard output):

| Outcome | Meaning | What to do |
| --- | --- | --- |
| `submitted` | The Host admitted a Work for the firing; the position moved. | Nothing. |
| `found` | An earlier request of this firing had reached the Host and its answer was lost; the Host returned that Work. The position moved. | Nothing. |
| `waiting` | The previous Work is still running; nothing was sent. | Nothing; the next firing tries again. |

**When a firing fails** (standard error says why; the exit status is 1, 2 usage or
3 not connected):

- Status 1 with `refused` or `invalid_params`: the Host did not admit the request.
  The position stays and the next firing reads the declaration and the Task file
  again: correct the file or the declaration.
- Status 3, no answer or an internal error: the request may or may not have
  reached the Host. The position stays and the whole request is kept; the next firing
  sends it again under the same key, even if its Task file or the declaration has changed since, so
  it is never a second Work. Start the Host if it is down.
- Status 2: the declaration or a Task file is wrong; `check` names the path.

See the [module boundaries](../architecture/component-boundaries.md) and
[recovery runbook](recovery-and-releases.md).
