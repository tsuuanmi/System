# schedule

The client a timer runs: `schedule fire --file <declaration>` submits the next Task of
an ordered list to the Host through `work.submit`, and remembers where it is. It is a
Coordinator under rules the operator wrote down beforehand
([ADR-0003](../../docs/decisions/ADR-0003-host-and-caller.md#bounded-schedules-and-reflection)),
not a scheduler: the Host has no new operation, systemd runs the declared cadence and the
Host's own ceilings hold the budget. It imports `api` and the `yaml` parser only, and
gives the Profile no row. How to declare, check, fire and install the timer is in
[the operations guide](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator).

## What is here

| File | What it does |
| --- | --- |
| `src/index.ts` | `run(argv, io)`: the commands `fire`, `check` and `install`, the declaration, the state file and the exit status. |
| `bin/schedule.ts` | The entry, through the socket in the Host home. `system schedule ...` runs it from the install. |

## The declaration

A YAML file the operator keeps, read at every firing: `name` (1 to 40 lowercase letters
or digits, single hyphens between them), `workflow`, optionally `project`, `repository`,
`ref` and `tier` (each passed to `work.submit` unchanged), and `tasks`, a list of at
least one path to a Task file, relative to the declaration. The list starts again after
its last Task. `round` is optional: the number of a pull request, a positive whole
number, which the client writes into the Task of each firing as a line of digits (a
`research` Task that holds `round` has its result posted on that pull request; the client
knows nothing of pull requests). It needs `project`, and no Task file of the list may hold
`round` itself (a declaration that names no round passes a Task file's own `round` unchanged, which is how one
list serves several rounds); each of these, and a `round` that is not a positive whole number, is usage
for `check` and `fire`. The request is kept whole, so a `pending` request keeps the round it
was made with and a change of `round` reaches the next new firing. Any other field, or a Task file that is not a YAML map, is refused as
usage, with the path of what is wrong.

`at` is optional: one systemd calendar expression, such as `at: daily`, or a list,
such as `at: [daily, weekly]`. Each expression must be a non-empty single line, and
a list must have at least one expression. Invalid `at` is usage for `check`, `fire`
and `install`, with the declaration's path. A firing validates its shape but does
not otherwise use it or include it in the submitted Task.

## Install the units

`system schedule install --file <declaration>` needs `at`. It validates every
expression with `systemd-analyze calendar` before writing anything; a refused
expression is usage, naming the expression and declaration. System does no calendar
arithmetic.

It writes `system-schedule-<name>.service` and `system-schedule-<name>.timer` in
`$XDG_CONFIG_HOME/systemd/user` (default `~/.config/systemd/user`). Each file is
written whole and renamed into place. The oneshot service runs
`<Host home>/bin/system schedule fire --file <absolute declaration path>`; the timer
has one `OnCalendar=` line per expression, in order, `Persistent=true` and
`WantedBy=timers.target`. A Host home or declaration path containing whitespace,
`%`, `$`, a quote or a backslash is usage; paths are not quoted for systemd.

After writing, install runs `systemctl --user daemon-reload` and
`systemctl --user try-restart system-schedule-<name>.timer`. This restarts an active
timer; it never enables or starts an inactive one. The first
`systemctl --user enable --now system-schedule-<name>.timer` is the operator's act.
After changing `at`, run install again. When both files already have exactly the
declared text, install writes nothing and only asks systemd whether the timer is
active, without validating the calendars again.

The JSON output names `schedule`, the `service` and `timer` paths, `written` and
`active`. Its `message` says when units are unchanged and gives the enable command
when the timer is inactive. Install does not contact the Host or change the state.

## The state

`<Host home>/schedules/<name>.json`, written whole and renamed into place: `next` (the
number of the next firing, from 0), `previous` (the Work ID of the last receipt) and,
while a submission has no answer yet, `pending` (`firing`, the Task file's path and
`request`: the parameters of `work.submit` without the key, as they were when the firing
was first made).

## A firing

1. With no `pending`: when `previous` is `running` on the Host, the outcome is `waiting`
   and nothing else happens. Otherwise the Task at `next` modulo the length of the list
   is read and `pending` is written, with the whole request, before it is sent.
2. `work.submit` goes with the pending request and the key `schedule/<name>/<firing>`;
   a firing that finds `pending` reads neither the declaration's fields nor the Task
   file for it (the declaration is still read for its `name`). The key comes from the position, not the clock, so two
   firings that overlap send the same request and get the same Work; no lock is needed.
3. A receipt for that key moves `next` to `firing + 1`, sets `previous`, clears
   `pending` and prints `submitted`, or `found` when the receipt says `duplicate`.
4. `refused` or `invalid_params` clears `pending` and leaves `next`; the next firing
   reads the declaration and the Task file again. Anything else (not connected, no answer, an internal
   error, a receipt for another key) leaves the state, `pending` included; the next
   firing sends the same request under the same key.

`check --file <declaration>` reads the same things, every Task file of the list
included (the first that is missing or not a YAML map is usage), and changes nothing: it prints the
next firing, its Task file, its round when the declaration has one, whether a submission is pending, the previous Work with its
status, and the action a firing would take (`submit`, `resume` or `wait`). With `at`,
it also prints `at` and `units`: `declared` when both installed files hold exactly
the declared texts, `different` when they differ, or `missing` when either is absent.
It reads the files without asking systemd anything.

Output is one JSON object on standard output; failures are on standard error in the form
of [`cli`](../cli/README.md). Exit status: 0 done, 1 the Host refused or failed the
request, 2 usage, 3 not connected. To start a schedule over, give it a new name: the keys
of an old name still find its old Works.
