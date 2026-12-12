/** `planChecks` and `decide` are pure: tables and fakes, no git and no process. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decide, planChecks, type PlanInput, type RunFacts } from '../src/check-plan.ts'
import type { Check } from '../src/checks.ts'

const check = (name: string, extra: Partial<Check> = {}): Check => ({ name, run: 'true', timeoutSeconds: 600, ...extra })
const none = new Map<string, string>()
const names = (list: readonly Check[]) => list.map((c) => c.name)
const plan = (input: Partial<PlanInput> & { checks: Check[] }) =>
  planChecks({ event: 'pull_request', touched: [], asItIs: false, failedBefore: new Set(), reusedNames: none, ...input })

const install = check('install', { setup: true })
const lint = check('lint', { paths: ['src/**'] })
const docs = check('docs', { paths: ['docs/**'] })
const merge = check('merge-only', { on: ['merge_group'] })

test('planChecks: the paths a change touches select the checks; the others are skipped', () => {
  const p = plan({ checks: [install, lint, docs], touched: ['src/a.ts'] })
  assert.deepEqual(names(p.wanted), ['install', 'lint'])
  assert.deepEqual(names(p.chosen), ['install', 'lint'])
  assert.deepEqual(p.skipped, ['docs'])
})

test('planChecks: a setup check runs only for a later check that runs; without one it is skipped', () => {
  const p = plan({ checks: [install, lint], touched: ['README.md'] })
  assert.deepEqual(names(p.chosen), [])
  assert.deepEqual(p.skipped, ['install', 'lint'])
})

test('planChecks: a check that failed earlier runs again, whatever the diff selects, and says so', () => {
  const p = plan({ checks: [install, lint, docs], touched: ['src/a.ts'], failedBefore: new Set(['docs']) })
  assert.deepEqual(names(p.chosen), ['install', 'lint', 'docs'])
  assert.equal(p.ranLabels.get('docs')!(1500), 'docs 1.5 s (failed earlier)')
  assert.equal(p.ranLabels.get('lint')!(250), 'lint 0.3 s')
})

test('planChecks: `on` selects by event; a commit checked as it is runs every check of the event', () => {
  assert.deepEqual(names(plan({ checks: [lint, merge], touched: ['src/a.ts'] }).chosen), ['lint'])
  assert.deepEqual(names(plan({ checks: [lint, merge], touched: ['src/a.ts'], event: 'merge_group' }).chosen), ['lint', 'merge-only'])
  const asIs = plan({ checks: [install, lint, docs, merge], asItIs: true })
  assert.deepEqual(names(asIs.chosen), ['install', 'lint', 'docs'])
  assert.deepEqual(asIs.skipped, ['merge-only'])
})

test('planChecks: a reused check is wanted, not chosen, and its setup check is dropped when nothing else runs', () => {
  const p = plan({ checks: [install, lint], touched: ['src/a.ts'], reusedNames: new Map([['lint', 'sha256:v1']]) })
  assert.deepEqual(names(p.wanted), ['install', 'lint'])
  assert.deepEqual(names(p.chosen), [])
  assert.deepEqual(p.skipped, ['install'])
  assert.equal(p.ranLabels.get('lint')!(9999), 'lint pass (reused sha256:v1)')
  const some = plan({ checks: [install, lint, docs], touched: ['src/a.ts', 'docs/a.md'], reusedNames: new Map([['lint', 'sha256:v1']]) })
  assert.deepEqual(names(some.chosen), ['install', 'docs'])
  assert.deepEqual(some.skipped, [])
})

const fail = (...n: string[]) => n.map((name) => ({ name, failure: `${name} (exit 1)` }))

/** The two re-runs as fakes that record the order they were called in. */
function fakes(script: { base: (Set<string> | undefined)[]; again?: Record<string, string | undefined> }) {
  const calls: string[] = []
  const bases = [...script.base]
  return {
    calls,
    runBase: async (n: string[]) => {
      calls.push(`base ${n.join(',')}`)
      return bases.shift()
    },
    rerunChange: async (n: string[]) => {
      calls.push(`change ${n.join(',')}`)
      return new Map(n.map((name) => [name, script.again?.[name]] as const))
    },
  }
}

test('decide: the base passes the failed check: go on with `fail` and a note, no re-run', async () => {
  const f = fakes({ base: [new Set()] })
  const d = await decide({ failedOnChange: fail('test'), base: 'b1', ...f })
  assert.deepEqual(d, { kind: 'go-on', failed: ['test (exit 1)'], baseNote: ' (test: the change broke it, the base passes)' })
  assert.deepEqual(f.calls, ['base test'])
})

test('decide: the base fails only some: the note names each, no re-run', async () => {
  const f = fakes({ base: [new Set(['a'])] })
  const d = await decide({ failedOnChange: fail('a', 'b'), base: 'b1', ...f })
  assert.deepEqual(d, { kind: 'go-on', failed: ['a (exit 1)', 'b (exit 1)'], baseNote: ' (a: the base fails it too; b: the change broke it, the base passes)' })
})

test('decide: the base cannot be checked out: nothing more is said', async () => {
  const f = fakes({ base: [undefined] })
  assert.deepEqual(await decide({ failedOnChange: fail('a'), base: 'b1', ...f }), { kind: 'go-on', failed: ['a (exit 1)'], baseNote: '' })
  assert.deepEqual(f.calls, ['base a'])
})

test('decide: failing on the base too and passing on the re-run is flaky', async () => {
  const f = fakes({ base: [new Set(['a', 'b'])], again: {} })
  const d = await decide({ failedOnChange: fail('a', 'b'), base: 'b1', ...f })
  assert.equal(d.kind, 'go-on')
  assert.ok(
    d.kind === 'go-on' && d.failed.length === 0 && d.baseNote === '' && d.flaky?.checks.join() === 'a,b' && d.flaky.note.includes('a (exit 1); b (exit 1)'),
    JSON.stringify(d),
  )
  assert.deepEqual(f.calls, ['base a,b', 'change a,b'])
})

test('decide: still failing on the change and on the base is inconclusive; the evidence order is change, base, change, base', async () => {
  const f = fakes({ base: [new Set(['a', 'b']), new Set(['b'])], again: { b: 'b (exit 2)' } })
  const d = await decide({ failedOnChange: fail('a', 'b'), base: 'b1', ...f })
  assert.deepEqual(d, {
    kind: 'settled',
    verdict: 'inconclusive',
    cause: 'load',
    check: 'b',
    reason: 'b: the base fails it too (base b1), also on a re-run once; failed on the change: a (exit 1); b (exit 1); and again: b (exit 2)',
  })
  assert.deepEqual(f.calls, ['base a,b', 'change a,b', 'base b'])
})

test('decide: a base that cannot be checked out for the second run is inconclusive too', async () => {
  const f = fakes({ base: [new Set(['a']), undefined], again: { a: 'a (exit 3)' } })
  const d = await decide({ failedOnChange: fail('a'), base: 'b1', ...f })
  assert.equal(d.kind === 'settled' && d.verdict, 'inconclusive')
})

test('decide: the base passes on the re-run while the change still fails: `fail`, naming both failures', async () => {
  const f = fakes({ base: [new Set(['a']), new Set()], again: { a: 'a (exit 2)' } })
  const d = await decide({ failedOnChange: fail('a'), base: 'b1', ...f })
  assert.deepEqual(d, {
    kind: 'settled',
    verdict: 'fail',
    check: 'a',
    reason: 'failed: a (exit 2) (the base passed on re-run once; the first run failed on both: a (exit 1))',
  })
})

const facts = (extra: Partial<RunFacts> = {}): RunFacts => ({ exitCode: 1, signal: null, timedOut: false, signature: 'sig-a', ...extra })

test('i-38: decide: the same failure on the change, its re-run, the base and its re-run is base-broken, not load', async () => {
  const same = { a: [facts(), facts(), facts(), facts()] }
  const run = (runs: Record<string, RunFacts[]>) => {
    const f = fakes({ base: [new Set(['a']), new Set(['a'])], again: { a: 'a (exit 1)' } })
    return decide({ failedOnChange: fail('a'), base: 'b1', factsOf: (name) => runs[name] ?? [], ...f })
  }
  const d = await run(same)
  assert.equal(d.kind === 'settled' && d.verdict, 'inconclusive')
  assert.equal(d.kind === 'settled' && d.cause, 'base-broken')
  assert.equal(d.kind === 'settled' && d.check, 'a')
  // Any one run that differs, or that timed out, is not base-broken: it stays `load`.
  for (const odd of [facts({ exitCode: 2 }), facts({ signal: 'SIGSEGV' }), facts({ signature: 'sig-b' }), facts({ timedOut: true })]) {
    for (const at of [0, 1, 2, 3]) {
      const runs = [facts(), facts(), facts(), facts()]
      runs[at] = odd
      const other = await run({ a: runs })
      assert.equal(other.kind === 'settled' && other.cause, 'load', JSON.stringify([at, odd]))
    }
  }
  // Fewer than four runs (the base could not be checked out again) is `load`.
  const few = await run({ a: [facts(), facts(), facts()] })
  assert.equal(few.kind === 'settled' && few.cause, 'load')
  // Every failing check must agree.
  const f2 = fakes({ base: [new Set(['a', 'b']), new Set(['a', 'b'])], again: { a: 'a (exit 1)', b: 'b (exit 1)' } })
  const mixed = await decide({
    failedOnChange: fail('a', 'b'),
    base: 'b1',
    factsOf: (name) => (name === 'a' ? same.a : [facts(), facts(), facts({ signature: 'x' }), facts()]),
    ...f2,
  })
  assert.equal(mixed.kind === 'settled' && mixed.cause, 'load')
})
