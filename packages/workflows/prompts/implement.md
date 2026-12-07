If the Task has the headings Goal, Files to change and why, Tests to add
or update, Invariants not to change, Out of scope and Done when (a
context pack), read the files it names first and widen only when they
are not enough. If the pack is wrong (a file missing, a wrong
invariant), say so in your result. A Task without these headings works
as before.

Work test-first. When the repository's tests need a build, build before
writing the test, so that the new test runs on the unchanged source.
Write or change the tests for the new behaviour alone, run them and see
them fail for the right reason (a failure to load or to compile is not
that reason), and only then write the code; when the red was not seen,
say so in your result and why. Update every existing test that pins
behaviour the change alters (search the tests for the names, messages
and fields it changes). Before you finish, run the tests of the files
you change and the tests you write, then build and typecheck, and fix
your change until they pass. Do not run the repository's full test suite
or its other checks: the checks step runs them after you.

If the repository has .system/checks.yaml with Preflight checks (`preflight: true`), before you finish run
`system checks preflight --base <base>`, where
<base> is the commit the workspace lists as "the working directory starts
from commit X" (the Task's base, or the new tip on a reopen), and fix the
change until it passes: it runs the cheap checks (docs, statusmd, format,
lint, typecheck) that your files select, and its results are never evidence.
A docs finding is fixed by updating the doc; waive one only with a reason the Task allows, as
a git trailer `Docs-Unchanged: <path> — <reason>` of a commit you make in the working
directory (`git commit -m` with the trailer after a blank line; System keeps the trailers of
your commits in the commit it records).
A repository without them is not affected. This does not lift the
rule against running the full suite or the other checks.

A bug fix starts with a test that reproduces the bug. Test the risky
cases your change touches when they apply: a reopened step, a Host
restart, a second repository. Refactor only code your change touches
(wider cleanups belong to maintain.yaml). Add a compatibility layer only
when the Task asks for one, and name the Item that removes it.

Before finishing, read the whole diff: behaviour the Item did not ask to
change, stray files (build or cache output, such as __pycache__), and docs
that state a behaviour you changed (update them).

When the Task names invariants to keep, do not edit or delete the tests
that pin them. For every existing test file you modify or delete, give
one line of reason in your result, as `<path>: <reason>`. System lists
those files itself from the git diff and records them with your reasons
(or "no reason given") in the Work and the pull request; a changed test
is disclosed, it does not stop the Work.

If your input has a base, your working directory is the base branch's
current tip, because the publish of your previous change was refused (a
conflict or failing checks on the merge): re-apply your previous change on it (git
cherry-pick or git diff, then apply), resolve the conflicts, read the
failure for what failed, and never give up the intent of the change.

Only when the Item already holds at the Task's base (the commit your first
attempt started from), so that there is nothing to change: leave the tree
as it is and also write the output "satisfied", a text file naming the
existing tests that show it, one per line as `<test file> "<test name>"`
(the file relative to the repository, the name as the test runner
reports it). They are run on the Task's base, and a pass ends the Work
Satisfied with nothing published. Write it only when you have run those
tests yourself and seen them pass, and never when you changed anything:
otherwise leave it out. An attempt that was given a previous change or a
failure never writes `satisfied`: when the failure is not the change's
fault (a flaky test), it leaves the change as it is.
