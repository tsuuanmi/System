/**
 * The failure schema (`failure@1`): what a producer (a Verifier, a Worker's Runtime, the controller, an effect) says of why
 * something failed, as fields. Every consumer (outside.ts, measures.ts, summary.ts, the controller's retry and Outside
 * holds, the schedule's two-failed-Works rule) reads these fields and never the English `reason` beside them. A record written
 * before this schema carries none, and its failure classes as `unknown`; no text is read back from it.
 *
 * Standards considered: RFC 9457 problem details (a machine `type` plus a human `detail`: `kind` and `reason`), JUnit XML and
 * TAP (a failed test is a name in a suite: `check` and `test`) and HTTP status semantics (429, 401). None carries a quota
 * reset or an account state, so the schema is a small closed set of its own, versioned with the record by `FAILURE_VERSION`.
 *
 * `kind` says what failed:
 * - `check`: a required check failed on the change; `check` names it, `test` its first failing test (`<file> "<name>"`), when known.
 * - `timeout`: an attempt was stopped by its stall limit or time limit (a check's own timeout is `check` with `cause: 'timeout'`).
 * - `quota`: the Account is out of quota or credits or rate limited (`resetsAt` is an ISO time when the vendor said one).
 * - `signed-out`: the Account's sign-in is missing, expired or refused.
 * - `locked`: the Account has been locked or disabled by its provider.
 * - `adapter`: the Runtime's CLI could not run the attempt (a denied headless action, a bad structured result, a bad model).
 * - `toolchain`: the sandbox lacked the toolchain the repository asks for.
 * - `restart`: the Host stopped before the attempt reported. `conflict`: a merge conflict at publish. `load`: the base fails
 *   the check too, or the sandbox layer was unavailable. `attach`: the web Runtime could not attach its text.
 * - `no-change`: the Worker's attempt changed nothing (the controller's own failure); `cause: 'entry-test-unchanged'` when a develop change leaves as it is a test its Item's Done when names under `entryTests` (donetest-1).
 * - `site`: the Site a web Worker drives failed (ADR-0031: a sent prompt it never showed, an answer it never finished); an Outside failure.
 * - `process`: System's own adapter or UI map is out of step with its Site (ADR-0031); a Process failure. Readers accept both kinds one release before
 *   any producer writes them (N-1, wfail-1; the producers are wfail-2); the release after that needs no compatibility path.
 * `cause` is the machine code the vendor gave (for example `RESOURCE_EXHAUSTED`, `http-429`), for the audit; `work report` groups a recurring class's failures by it and `check` (reportcause-1).
 */
import { z } from 'zod'

export const FAILURE_VERSION = 1

/**
 * Flaky (GLOSSARY: a check that both fails and passes on the same tree), the one encoding: a field on the passing verdict, never a
 * word in its `reason`. `firstRun` is the failed verdict the controller's re-run of the same change (`retry.rerunUnchanged`) followed;
 * `checks` are the checks that failed first and passed on the Verifier's own re-run of the change (sc-13). `failures.ts` `flaky()` reads it.
 */
export const flakySchema = z.object({ firstRun: z.string().optional(), checks: z.array(z.string()).optional() }).strict()
export type FlakyFields = z.infer<typeof flakySchema>

export const FAILURE_KINDS = [
  'check',
  'timeout',
  'quota',
  'signed-out',
  'adapter',
  'toolchain',
  'restart',
  'conflict',
  'load',
  'attach',
  'no-change',
  'site',
  'process',
  'locked',
] as const
export type FailureKind = (typeof FAILURE_KINDS)[number]

export const failureSchema = z
  .object({
    kind: z.enum(FAILURE_KINDS),
    check: z.string().optional(),
    test: z.string().optional(),
    cause: z.string().optional(),
    resetsAt: z.string().optional(),
  })
  .strict()
export type FailureFields = z.infer<typeof failureSchema>
