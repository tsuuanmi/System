# The test standard

How to apply [the skill](SKILL.md).

## Name the break

A production change that turns the test red must be a bug, not only a decision (a constant, the wording of a message, a private
shape). Else test the behaviour that depends on it: for a script, config or document, run its consumer and assert the effect.

An expected value is a literal, a hand-worked example, the specification or a published value, never one computed by the code
under test or the same formula.

## Exercise the real thing

Run real code through its public seam, with real files and processes, and observe the result where a caller would. Rewrite at
the seam a test that breaks on a refactor.

- A fake stands only for what is slow, external, paid or credentialed: a network API, email, the clock, randomness. Pass it in,
  keep one shared copy, mirror the full real shape, and assert nothing about the fake itself.
- When arguments, call order or count are the contract (a payment, an external API), assert them; give success, error and
  malformed input their own fixture.
- A method that only tests call lives in the test helpers, never in production code.


## Reliable by construction

- Assert exit codes, JSON, structured fields and files, not a tool's human-readable text.
- Each test owns its directory, ports, environment and state, and never touches the real repository, home or service, nor a real
  credential.
- Wait for a condition, not for a duration; pin the clock and the random seed.
- A missing prerequisite fails the test; a skip happens only behind an explicit, named switch.

## Automation and scripts

- Test the dry run, the real run, a second run that changes nothing more, and an interrupted run resumed.
- A step whose side effect is unknown after a failure (a payment, a push) is tested to stop and report, never to retry blindly.
