# Verification probes

Seven fixtures run through the real Verifiers, for
[RES-0034](../RES-0034-verification-production-readiness-audit.md) section 3.
Each test asserts a `pass` that the fixture's stated requirement does not
deserve, so a test that fails means the behaviour changed and RES-0034 is
out of date. Nothing gates on them and no check runs them.

Run from the repository root, after `corepack pnpm install` and
`corepack pnpm build` (Node 24.9 or later):

```sh
node --import ./packages/testing/support/clean-git-env.mjs --test docs/research/verification-probes/verification-probes.test.ts
```

| Probe | Fixture | Verdict on 2026-12-03 at `123741c094c1` |
| --- | --- | --- |
| SCI-P1 | The quotation is on the page; the claim contradicts it; the report has an uncited paragraph | pass |
| SCI-P2 | One confirmed source and five URLs that answer 404 | pass |
| SCI-P3 | One confirmed source and one readable page without its quotation | pass |
| DEV-P4 | The change breaks the code and empties the script the pinned check calls | pass; no changed test listed |
| DEV-P5 | The change breaks the code and turns the test's assertion into a tautology | pass; the test file listed as modified |
| DEV-P6 | `satisfied-tests-v1` with one named test, for a Task that states two obligations | pass |
| DEV-P7 | A check reads a file outside its `paths`; that file changes after an earlier pass | pass, reused |

DEV-P4 first shows that the broken code alone fails the pinned check.
