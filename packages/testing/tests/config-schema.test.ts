/**
 * plug-12 (ADR-0017 decision 4): `artifacts`, `work`, `effects` and `verifiers` export `Config` as a Cordis schema, so the Loader
 * validates a row's config at activation and refuses a wrongly typed field, naming it. A valid (or empty) config still activates.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testRefusals } from '../support/loader.ts'

const wrong: { id: string; config: unknown; message: RegExp }[] = [
  { id: 'artifacts', config: 'oops', message: /expected object but got oops/ },
  { id: 'work', config: { stallMinutes: 'ten' }, message: /stallMinutes expected number but got ten/ },
  { id: 'work', config: { admission: { maxCpuPressure: 'high' } }, message: /maxCpuPressure expected number but got high/ },
  { id: 'work', config: { admission: { maxCpuPressure: -1 } }, message: /maxCpuPressure/ },
  { id: 'effects', config: { tokenRef: 7 }, message: /tokenRef expected string but got 7/ },
  { id: 'effects', config: { mergeInto: 'dev' }, message: /mergeInto/ },
  { id: 'verifiers', config: { maxConcurrentChecks: 'two' }, message: /maxConcurrentChecks expected number but got two/ },
  { id: 'verifiers', config: { maxConcurrentChecks: 0 }, message: /maxConcurrentChecks expected number >= 1 but got 0/ },
  { id: 'verifiers', config: { maxConcurrentChecks: 1.5 }, message: /maxConcurrentChecks/ },
  { id: 'verifiers', config: { checkEnv: { A: 1 } }, message: /checkEnv/ },
]

testRefusals(wrong)

test('the defaults of today are the schema defaults', () => {
  const parse = (schema: unknown, value: unknown) => (schema as { (value: unknown): unknown })(value)
  return import('../../work/src/index.ts').then(async (work) => {
    const effects = await import('../../effects/src/index.ts')
    const verifiers = await import('../../verifiers/src/index.ts')
    assert.deepEqual(parse(work.Config, undefined), {
      stallMinutes: 10,
      admission: { maxCpuPressure: 30 },
      approval: { heldWork: true, verifyAgain: true, releaseApprove: true, accounts: true, clients: ['claude-code'] },
    })
    assert.deepEqual(parse(effects.Config, undefined), {
      remote: 'origin',
      base: 'dev',
      mergeInto: [],
      apiUrl: 'https://api.github.com',
      apiBackstopMs: 300_000,
      tokenRef: 'GITHUB_TOKEN',
    })
    assert.equal((parse(verifiers.Config, undefined) as { maxConcurrentChecks: number }).maxConcurrentChecks, 2)
  })
})
