/**
 * wfail-3 (ADR-0031 decision 3): a `process` failure runs again on another Provider when the step has one; with one
 * Provider the Work fails after one attempt.
 */
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { stringify } from 'yaml'
import { gitIn } from '../support/repo.ts'

const caps = ['repo.write', 'develop.implement', 'tier.standard']
const setups = {
  two: { refs: ['alpha/one', 'alpha/two', 'beta/one'] },
  one: { refs: ['alpha/one', 'alpha/two'] },
}

function repoIn(home: string): string {
  const repo = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => gitIn(repo, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(repo, 'README.md'), 'smoke test\n')
  mkdirSync(join(repo, '.system', 'items'), { recursive: true })
  writeFileSync(
    join(repo, '.system', 'items', 'f-1.yaml'),
    stringify({
      id: 'f-1',
      title: 'Fails in the Process',
      goal: 'Smoke fixture',
      anchors: [{ path: 'README.md', excerpt: 'smoke test' }],
      files: [{ path: 'README.md', why: 'already there' }],
      tests: [],
      entryNone: 'smoke fixture',
      doneWhen: [{ text: 'it runs' }],
    }),
  )
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  return repo
}

for (const [name, { refs }] of Object.entries(setups)) {
  const cli = systemCli(`system-provider-retry-${name}`, { SYSTEM_OPERATOR_ID: 'tester' })
  const home = cli.home
  const log = join(home, 'fake.log')
  before(async () => {
    assert.equal(cli.run(['init']).status, 0)
    writeFileSync(
      join(home, 'profiles', 'system', 'cordis.patch.yml'),
      withFakes({ workers: caps, workerRefs: refs, verifiers: ['code.required-checks'], effects: ['git.publish'] }),
    )
    appendFileSync(log, '')
    await cli.start({ env: { SYSTEM_FAKE_FAIL: 'implement', SYSTEM_FAKE_FAIL_KIND: 'process', SYSTEM_FAKE_FAIL_REF: 'alpha', SYSTEM_FAKE_LOG: log } })
  })
  after(async () => {
    await cli.stop()
    rmSync(home, { recursive: true, force: true })
  })

  test(`wfail-3: a process failure with ${name} Provider(s)`, () => {
    const repo = repoIn(home)
    // `work report` lists a class from two Works on.
    for (let i = 0; i < (name === 'two' ? 1 : 2); i += 1) cli.run(['items', 'carry', 'f-1', '--repo', repo])
    const report = JSON.parse(cli.run(['work', 'report', '--since', '2000-01-01']).stdout)
    const attempts = readFileSync(log, 'utf8')
      .split('\n')
      .filter((l) => l.includes(' implement ')).length
    if (name === 'two') {
      // alpha/one failed; alpha/two (same Provider) is skipped; beta/one takes the step.
      assert.equal(attempts, 2)
      assert.ok(!report.recurringClasses.some((c: { class: string }) => c.class === 'process'), JSON.stringify(report))
    } else {
      // One attempt per Work: the other Account of the Provider is not tried.
      assert.equal(attempts, 2)
      assert.deepEqual(
        report.recurringClasses.map((c: { class: string; count: number }) => [c.class, c.count]),
        [['process', 2]],
      )
    }
  })
}

{
  const cli = systemCli('system-signed-out-retry', { SYSTEM_OPERATOR_ID: 'tester' })
  const home = cli.home
  const log = join(home, 'fake.log')
  before(async () => {
    assert.equal(cli.run(['init']).status, 0)
    writeFileSync(
      join(home, 'profiles', 'system', 'cordis.patch.yml'),
      withFakes({ workers: caps, workerRefs: ['alpha/one', 'beta/one'], verifiers: ['code.required-checks'], effects: ['git.publish'] }),
    )
    appendFileSync(log, '')
    await cli.start({ env: { SYSTEM_FAKE_FAIL: 'implement', SYSTEM_FAKE_FAIL_KIND: 'signed-out', SYSTEM_FAKE_FAIL_REF: 'alpha', SYSTEM_FAKE_LOG: log } })
  })
  after(async () => {
    await cli.stop()
    rmSync(home, { recursive: true, force: true })
  })

  test('signretry-1: a signed-out failure runs again on another Account and succeeds', () => {
    const repo = repoIn(home)
    const result = JSON.parse(cli.run(['items', 'carry', 'f-1', '--repo', repo]).stdout)
    assert.equal(result.outcome, 'succeeded')
    assert.equal(result.account, 'beta/one')
    const attempts = readFileSync(log, 'utf8')
      .split('\n')
      .filter((l) => l.includes(' implement ')).length
    assert.equal(attempts, 2)
  })
  test('reportspend-1: through a real Host, work report puts a failed attempt under spend.failed and the attempt that succeeded after it under spend.accepted', () => {
    const repo = repoIn(home)
    assert.equal(JSON.parse(cli.run(['items', 'carry', 'f-1', '--repo', repo]).stdout).outcome, 'succeeded')
    const { spend } = JSON.parse(cli.run(['work', 'report', '--since', '2000-01-01']).stdout)
    const count = (part: { attempts: Record<string, number> }) => Object.values(part.attempts).reduce((n, c) => n + c, 0)
    assert.ok(count(spend.failed) >= 1, JSON.stringify(spend))
    assert.ok(count(spend.accepted) >= 1, JSON.stringify(spend))
    assert.equal(count(spend.unaccepted), 0, JSON.stringify(spend))
  })
  test('reportoper-1: through a real Host, work report lists a signed-out failure under needsOperator', () => {
    const repo = repoIn(home)
    // The Host is shared with the tests above, which carried the same Item: only the Works of this carry are in the range.
    const since = new Date().toISOString()
    assert.equal(JSON.parse(cli.run(['items', 'carry', 'f-1', '--repo', repo]).stdout).outcome, 'succeeded')
    const { needsOperator } = JSON.parse(cli.run(['work', 'report', '--since', since]).stdout)
    assert.equal(needsOperator.length, 1, JSON.stringify(needsOperator))
    assert.equal(needsOperator[0].cause, 'signed-out')
    assert.equal(needsOperator[0].count, 1)
  })
}
