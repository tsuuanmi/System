/**
 * `satisfied-tests-v1` (ro-15, Satisfied), the small mode of `code.required-checks`: the Task's base is not judged by the repository's checks but by exactly
 * the tests the verify step's input `tests` names (one `<test file> "<test name>"` per line), run with `node --test-name-pattern <file>` (the file itself,
 * not `--test`, which counts the file as a test that passed) after the pinned setup checks (a check with `setup: true`).
 * A listed test that matches nothing is a failure, so a wrong name never passes.
 */
import { statSync } from 'node:fs'
import { isAbsolute, join, normalize, sep } from 'node:path'
import type { Artifacts } from '@system/artifacts/contract'
import { isSetup } from '@system/work/contract'
import type { VerifyResult } from '@system/work'
import type { Check, Checks } from './checks.ts'

export const SATISFIED_TESTS = 'satisfied-tests-v1'

const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** The tests a `satisfied-tests-v1` run names: `<test file> "<test name>"` per line, files relative to the repository and inside it. */
export function parseTests(text: string): { file: string; name: string }[] {
  const tests = text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => {
      const match = /^(\S+) "(.+)"$/.exec(line)
      if (!match) throw new Error(`not a test line (<test file> "<test name>"): ${line}`)
      const file = normalize(match[1]!)
      if (isAbsolute(file) || file.split(sep).includes('..')) throw new Error(`the test file ${match[1]} is not inside the repository`)
      return { file, name: match[2]! }
    })
  if (!tests.length) throw new Error('no test named')
  if (tests.length > 50) throw new Error(`${tests.length} tests named; at most 50`)
  return tests
}

export interface SatisfiedTestsDeps {
  artifacts: Artifacts
  /** The artifact ID of the input `tests`, if the request names one. */
  tests: string | undefined
  checks: Checks
  worktree: string
  commit: string
  /** The bound of one named test (the verifiers row's `namedTestTimeoutSeconds`). */
  timeoutSeconds: number
  /** Run one check on the commit's worktree and store its `check-run@1`. */
  runOne: (check: Check) => Promise<{ id: string; failed?: string; ms: number }>
  verdict: (v: VerifyResult['verdict'], reason: string, evidence: string[], cause?: VerifyResult['cause'], failedCheck?: string) => VerifyResult
}

export async function satisfiedTests({
  artifacts,
  tests,
  checks,
  worktree,
  commit,
  timeoutSeconds,
  runOne,
  verdict,
}: SatisfiedTestsDeps): Promise<VerifyResult> {
  const evidence: string[] = []
  const failed: string[] = []
  let listed: ReturnType<typeof parseTests>
  try {
    if (!tests) throw new Error('no input `tests` naming them')
    listed = parseTests(Buffer.from(await artifacts.readBytes(tests)).toString('utf8'))
    for (const { file } of listed)
      if (!statSync(join(worktree, file), { throwIfNoEntry: false })?.isFile()) throw new Error(`no test file ${file} at ${commit}`)
  } catch (error) {
    return verdict('error', `cannot run the named tests: ${(error as Error).message}`, [])
  }
  // The pinned setup checks, then exactly the named tests; a test counts only when it ran (`# pass` of at least one) and nothing failed.
  const plan: Check[] = [
    ...checks.checks.filter(isSetup),
    ...listed.map(({ file, name }, n) => {
      const pattern = `/(^| )${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$/`
      return {
        name: `${file} "${name}"`,
        timeoutSeconds,
        run: `out="$HOME/test-${n}.out"; node --test-reporter=tap --test-name-pattern=${quote(pattern)} ${quote(file)} > "$out" 2>&1; s=$?; cat "$out"; [ "$s" -eq 0 ] && grep -Eq '^# pass [1-9]' "$out" && ! grep -Eq '^# fail [1-9]' "$out"`,
      }
    }),
  ]
  const failedChecks: string[] = []
  for (const check of plan) {
    const result = await runOne(check)
    evidence.push(result.id)
    if (result.failed) {
      failed.push(result.failed)
      failedChecks.push(check.name)
    }
    if (result.failed && isSetup(check)) break
  }
  return failed.length
    ? verdict('fail', `the named tests did not all pass on ${commit}: ${failed.join('; ')}`, evidence, undefined, failedChecks[0])
    : verdict('pass', `the ${listed.length} named test(s) passed on ${commit}: ${listed.map(({ file, name }) => `${file} "${name}"`).join(', ')}`, evidence)
}
