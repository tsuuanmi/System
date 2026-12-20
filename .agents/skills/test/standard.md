# The test standard

Read when writing or changing a test, a fake, a fixture or a test helper. Two rules: a test names the break it catches, and it exercises the real thing.

## Name the break

Before the body, answer: which production change makes this test fail, and is that change a bug or a decision?

- Cannot name one → test an observable behaviour instead.
- Only a decision (a constant, the wording of a message, a private shape) → a change detector: test the behaviour that depends on the decision.
- "The source text changed" → run the script, config or document's consumer and assert its effect, instead of grepping its text.

Expected values come from an independent source: a literal, a hand-worked example, the specification, a published reference value. An expectation computed by the code under test, its helpers or the same formula (`expect(add(a, b)).toBe(a + b)`) is **tautological**: it passes whatever the code does.

## Exercise the real thing

Run real code through its public seam: real files in a temporary directory, a real git repository, a real child process, an in-memory database or a local server. A test reads like a specification of what the code does, not how: it survives a refactor that keeps the behaviour, and breaks only when the behaviour changes.

- **Through the interface.** Observe the result where a caller would: read back what `create` stored with `get`, not with a query into its table; call the public function, not a private helper.
- **Fake only at the system boundary**: what is slow, external, paid or credentialed (a network API, a payment, email, the clock, randomness). Your own modules and internal collaborators stay real. Keep one shared copy of each fake.
- **Design for substitution.** Pass a boundary dependency in (a client, a clock, a random source) instead of constructing it inside, and give it one function per external operation (`getUser`, `createOrder`) rather than one generic `fetch`, so each fake returns one known shape.
- An assertion about the fake itself proves nothing: assert the code's output, record or side effect.
- A fake mirrors the full real shape (every field of the response or record), so code that reads an omitted field fails in the test, not in production.
- When arguments, call order or count are the contract (a payment, an external API), assert them; give success, error and malformed input their own fixture.
- A method only tests call lives in test helpers, never in production code.
- When mock setup outgrows the test, switch to an integration test with real components.
- A test that breaks on a refactor without a behaviour change is coupled to the implementation (a private method, an internal call count, a side channel): rewrite it at the seam.

## Reliable by construction

- **Machine-readable output.** Assert exit codes, JSON, structured fields and files; a regex over a tool's human-readable text breaks on its next release.
- **Isolated.** Each test owns its directory, ports, environment and state, so tests run in any order and in parallel, and never touch the real repository, home or service.
- **No secrets.** A test reads no real credential.
- **No clock bounds.** Wait for a condition, not a duration; a sleep is either too short on a busy machine or wasted on an idle one.
- **Fails loud.** A missing prerequisite fails the test; a skip happens only behind an explicit, named switch.

## Scientific and numeric code

- **Known answers.** Small hand-checkable inputs with results worked out by hand, from a closed form, or from a published reference (a textbook example, a reference dataset); never the current output pasted back as "expected".
- **Tolerances stated.** Floating-point results are compared with an explicit absolute and relative tolerance chosen from the method's error, never with `==` and never with a tolerance loosened until the test passes.
- **Invariants and properties.** Conservation, symmetry, monotonicity, bounds (a probability in [0, 1], counts never negative), round trips (parse then write gives the input) and agreement with a slow, obviously correct implementation on random inputs.
- **Edge data.** Empty input, one record, missing values, duplicates, the boundaries of every filter and threshold, and malformed records.
- **Determinism.** Seed every random generator and record the seed; pin the data by hash and the tool versions, so a test's red is the code's, not the environment's.
- **Golden files** (a whole output compared with a stored one) are for outputs too large to assert piece by piece; each update of one is reviewed as a diff with its reason, never regenerated blind.

## Automation and scripts

- Run the script with controlled inputs in a temporary directory and assert its exit code, its output files and its side effects.
- Test the dry run and the real run, the second run (idempotence: running it twice changes nothing more), and an interrupted run resumed.
- A step whose side effect is unknown after a failure (a payment, a push, a message sent) is tested to stop and report, never to retry blindly.

## Mutation check

Before finishing, mutate the code in your head: a wrong argument or constant, the wrong branch, a missing side effect or state change, an empty return, no check for empty, unauthorized or malformed input, an off-by-one at a threshold. Each realistic mutation turns at least one test red; one that none catches is unprotected behaviour.
