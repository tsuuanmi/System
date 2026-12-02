import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factsOf } from '../src/facts.ts'
import { mergedWork, workRecord } from '../../testing/support/records.ts'

const verdictId = `sha256:${'c'.repeat(64)}`

test('a merged Work: merged, the commit on dev, its Item, Account and times', () => {
  const facts = factsOf(mergedWork('work:1', { account: 'codex/main', mergeCommit: 'abc1234', item: { id: 'a-1', repository: '/r' } }))
  assert.equal(facts.merged, true)
  assert.equal(facts.mergeCommit, 'abc1234')
  assert.equal(facts.mergeOperation, 'op:1')
  assert.deepEqual(facts.item, { id: 'a-1', repository: '/r' })
  assert.equal(facts.status, 'succeeded')
  assert.equal(facts.account, 'codex/main')
  assert.equal(facts.admittedAt, '2026-11-28T00:00:00.000Z')
  assert.equal(facts.lastEventAt, '2026-11-28T00:00:05.000Z')
})

test('an applied effect that did not merge into dev, a failed one and a held one are not merged', () => {
  for (const record of [
    workRecord().publish('publish', { merged: false }).build(),
    workRecord().publish('publish', { state: 'failed' }).build(),
    workRecord().publish('publish', { state: 'absent' }).finish('held').build(),
    workRecord().build(),
  ]) {
    const facts = factsOf(record)
    assert.equal(facts.merged, false)
    assert.equal(facts.mergeCommit, undefined)
    assert.equal(facts.mergeOperation, undefined)
  }
})

test('a merge effect with no recorded commit is merged with no commit', () => {
  const facts = factsOf(workRecord().publish('publish').finish().build())
  assert.equal(facts.merged, true)
  assert.equal(facts.mergeCommit, undefined)
})

test('a Work with no Item and no dispatch has neither; a Satisfied Work says so', () => {
  const facts = factsOf(workRecord().event({ type: 'terminal', outcome: 'succeeded', reason: 'held at base', results: {}, result: 'satisfied' }).build())
  assert.equal(facts.item, undefined)
  assert.equal(facts.account, undefined)
  assert.deepEqual(facts.accounts, [])
  assert.equal(facts.satisfied, true)
  assert.equal(facts.merged, false)
})

test('the Account is the last Worker dispatch; a verifier dispatch is not an Account', () => {
  const facts = factsOf(
    workRecord()
      .dispatch('implement', { account: 'claude/a' })
      .observe('implement')
      .dispatch('review', { account: 'verifier/x', executor: 'verifier' })
      .dispatch('fix', { account: 'codex/b' })
      .dispatch('fix2', { account: 'claude/a' })
      .build(),
  )
  assert.equal(facts.account, 'claude/a')
  assert.deepEqual(facts.accounts, ['claude/a', 'codex/b'])
})

test('the failed verdict is the last one that did not pass and has an Artifact', () => {
  const none = factsOf(workRecord().verify('checks', { verdict: 'pass', verdictId }).build())
  assert.equal(none.failedVerdict, undefined)
  const later = `sha256:${'d'.repeat(64)}`
  const facts = factsOf(
    workRecord()
      .verify('checks', { verdict: 'fail', verdictId })
      .verify('checks', { verdict: 'inconclusive', verdictId: later })
      .verify('checks', { verdict: 'pass', verdictId: `sha256:${'e'.repeat(64)}` })
      .verify('checks', { verdict: 'error' })
      .build(),
  )
  assert.equal(facts.failedVerdict, later)
})

test('usage sums observed attempts; an attempt without usage or cost is counted apart and makes the cost not known', () => {
  const facts = factsOf(
    workRecord()
      .dispatch('a')
      .observe('a', { usage: { input: 100, output: 7, cacheRead: 60, cacheWrite: 10, costUsd: 0.5 } })
      .dispatch('b')
      .observe('b', { usage: { input: 40, output: 3, costUsd: 0.25 } })
      .dispatch('c')
      .observe('c', { status: 'cancelled', usage: 'unknown' })
      .build(),
  )
  assert.deepEqual(facts.usage, {
    inputTokens: 140,
    cacheReadTokens: 60,
    cacheWriteTokens: 10,
    freshInputTokens: 30,
    outputTokens: 10,
    splitInputTokens: 100,
    cacheReadShare: 0.6,
    observedAttempts: 2,
    unsplitAttempts: 1,
    unknownAttempts: 1,
    costUsd: 0.75,
    costKnown: false,
  })
})

test('usage of a Work with no attempt is empty and its cost is known; a cost-less attempt gives no costUsd', () => {
  const none = factsOf(workRecord().build()).usage
  assert.equal(none.cacheReadShare, 'unknown')
  assert.equal(none.costUsd, undefined)
  assert.equal(none.costKnown, true)
  const unpriced = factsOf(
    workRecord()
      .dispatch('a')
      .observe('a', { usage: { input: 1 } })
      .build(),
  ).usage
  assert.equal(unpriced.costUsd, undefined)
  assert.equal(unpriced.costKnown, false)
})

test('the builder folds the same state the controller would: replay matches', () => {
  const record = mergedWork('work:2', { account: 'claude/main' })
  assert.equal(record.state.status, 'succeeded')
  assert.equal(record.state.steps.implement!.state, 'succeeded')
  assert.equal(record.state.effects['op:1']!.state, 'applied')
})
