import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assessCoverage, type CoverageObligation, type CoverageObservation, type EvidenceVerifier } from '../src/coverage.ts'

const hash = (character: string): string => `sha256:${character.repeat(64)}`
const subject = hash('a')
const criteria = hash('b')
const raw = hash('c')
const stale = hash('d')
const proof: CoverageObligation = { id: 'claim-1', subject, criteria, requiredOracle: 'claim-support' }
const observation: CoverageObservation = {
  obligationId: 'claim-1', subject, criteria, oracle: 'claim-support', outcome: 'pass', assessor: 'independent-science-review', evidence: [raw],
}
function store(available: readonly string[] = [raw, subject, criteria]): EvidenceVerifier {
  return {
    async verify(id) {
      return available.includes(id) ? { bytes: 200, blob: true } : { problem: 'unavailable' }
    },
  }
}
const state = async (obligations: readonly CoverageObligation[], observations: readonly CoverageObservation[], available: readonly string[] = [raw, subject, criteria]) =>
  (await assessCoverage(store(available), obligations, observations)).items[0]

test('quote existence is not evidence that a scientific claim follows from the source', async () => {
  const item = await state([proof], [{ ...observation, oracle: 'quote-existence' }])
  assert.equal(item?.state, 'unproved')
  assert.match(item!.reason, /required oracle claim-support/)
})
test('passing an exact check does not automatically establish a different obligation', async () => {
  const item = await state([{ ...proof, requiredOracle: 'reproduction' }], [{ ...observation, oracle: 'check-execution' }])
  assert.equal(item?.state, 'unproved')
})
test('matched, verified evidence and independent assessor yields evidence coverage, not Work acceptance', async () => {
  const report = await assessCoverage(store(), [proof], [observation])
  assert.equal(report.kind, 'proof-coverage@1')
  assert.equal(report.complete, true)
  assert.equal(report.counts.evidenced, 1)
  assert.deepEqual(report.items[0]?.evidence, [raw])
  assert.ok(!('verdict' in report))
})
test('wrong subject or criteria makes observations stale, never pass', async () => {
  assert.equal((await state([proof], [{ ...observation, subject: stale }]))?.state, 'stale')
  assert.equal((await state([proof], [{ ...observation, criteria: stale }]))?.state, 'stale')
})
test('negative independent evidence overrides a matching positive observation', async () => {
  const item = await state([proof], [observation, { ...observation, outcome: 'fail', evidence: [raw] }])
  assert.equal(item?.state, 'refuted')
  assert.deepEqual(item?.evidence, [raw])
})
test('missing or corrupted evidence and evidence-free passes are unproved', async () => {
  assert.equal((await state([proof], [observation], []))?.state, 'unproved')
  assert.equal((await state([proof], [{ ...observation, evidence: [] }]))?.state, 'unproved')
  const report = await assessCoverage(store([]), [proof], [observation])
  assert.equal(report.complete, false)
})
test('no oracle is separate from no observation; inconclusive and error never pass', async () => {
  assert.equal((await state([{ ...proof, oracleAvailable: false }], []))?.state, 'no-oracle')
  assert.equal((await state([proof], []))?.state, 'unproved')
  assert.equal((await state([proof], [{ ...observation, outcome: 'inconclusive' }]))?.state, 'unproved')
  assert.equal((await state([proof], [{ ...observation, outcome: 'error' }]))?.state, 'unproved')
})
test('unknown, ambiguous or unbound inputs fail closed', async () => {
  await assert.rejects(() => assessCoverage(store(), [proof, proof], []), /unique/)
  await assert.rejects(() => assessCoverage(store(), [proof], [{ ...observation, assessor: '' }]), /assessor/)
  await assert.rejects(() => assessCoverage(store(), [proof], [{ ...observation, subject: 'main' }]), /Artifact ID/)
  await assert.rejects(() => assessCoverage(store(), [proof], [{ ...observation, obligationId: 'not-known' }]), /unknown obligation/)
  const report = await assessCoverage(store(), [], [])
  assert.equal(report.complete, false)
})
test('a missing subject or criteria can never produce complete coverage', async () => {
  assert.equal((await state([proof], [observation], [raw, criteria]))?.state, 'unproved')
  assert.equal((await state([proof], [observation], [raw, subject]))?.state, 'unproved')
})
test('invalidated source makes coverage unproved even when earlier evidence passed', async () => {
  const proofWithTwo = { ...observation, evidence: [raw, stale] }
  assert.equal((await state([proof], [proofWithTwo], [raw, subject, criteria]))?.state, 'unproved')
})
