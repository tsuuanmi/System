/**
 * wfail-1: a Worker's failure fields of kind `site` (ADR-0031) reach `work report` through a real Host as the Outside
 * cause `site`, not `unrecorded` or `unknown`.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fakeAgent, repo, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { stringify } from 'yaml'
import { git, gitIn } from '../support/repo.ts'

const cli = systemCli('system-failure-kinds', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  writeFileSync(
    patch,
    withFakes({ workers: ['repo.write', 'develop.implement', 'tier.standard'], verifiers: ['code.required-checks'], effects: ['git.publish'] }),
  )
  await cli.start({ env: { SYSTEM_FAKE_FAIL: 'implement', SYSTEM_FAKE_FAIL_KIND: 'site' } })
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('wfail-1: two Works whose Worker fails with kind site are counted under the Outside cause site', () => {
  const repo = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => gitIn(repo, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(repo, 'README.md'), 'smoke test\n')
  mkdirSync(join(repo, '.system', 'items'), { recursive: true })
  writeFileSync(
    join(repo, '.system', 'items', 'f-1.yaml'),
    stringify({
      id: 'f-1',
      title: 'Fails on the Site',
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
  for (let i = 0; i < 2; i += 1) cli.run(['items', 'carry', 'f-1', '--repo', repo])
  const report = cli.run(['work', 'report', '--since', '2000-01-01'])
  assert.equal(report.status, 0, report.stderr)
  const parsed = JSON.parse(report.stdout)
  assert.equal(parsed.unrecordedFailures, 0)
  assert.equal(parsed.unknownFailures, 0)
  assert.deepEqual(
    parsed.recurringClasses.map((c: { class: string; count: number }) => [c.class, c.count]),
    [['site', 2]],
  )
})

test('lockkind-1: two Works whose Worker fails with kind locked are counted under the Outside cause locked', async () => {
  const lockedCli = systemCli('system-failure-kinds-locked', { SYSTEM_OPERATOR_ID: 'tester' })
  const lockedHome = lockedCli.home
  try {
    assert.equal(lockedCli.run(['init']).status, 0)
    writeFileSync(
      join(lockedHome, 'profiles', 'system', 'cordis.patch.yml'),
      withFakes({ workers: ['repo.write', 'develop.implement', 'tier.standard'], verifiers: ['code.required-checks'], effects: ['git.publish'] }),
    )
    await lockedCli.start({ env: { SYSTEM_FAKE_FAIL: 'implement', SYSTEM_FAKE_FAIL_KIND: 'locked' } })
    const repo = mkdtempSync(join(lockedHome, 'repo-'))
    const git = (...args: string[]) => gitIn(repo, args)
    git('init', '--quiet', '-b', 'dev')
    writeFileSync(join(repo, 'README.md'), 'smoke test\n')
    mkdirSync(join(repo, '.system', 'items'), { recursive: true })
    writeFileSync(
      join(repo, '.system', 'items', 'f-1.yaml'),
      stringify({
        id: 'f-1',
        title: 'Account locked',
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
    for (let i = 0; i < 2; i += 1) lockedCli.run(['items', 'carry', 'f-1', '--repo', repo])
    const report = lockedCli.run(['work', 'report', '--since', '2000-01-01'])
    assert.equal(report.status, 0, report.stderr)
    const parsed = JSON.parse(report.stdout)
    assert.equal(parsed.unrecordedFailures, 0)
    assert.equal(parsed.unknownFailures, 0)
    assert.deepEqual(
      parsed.recurringClasses.map((c: { class: string; count: number }) => [c.class, c.count]),
      [['locked', 2]],
    )
  } finally {
    await lockedCli.stop()
    rmSync(lockedHome, { recursive: true, force: true })
  }
})

test('reportcause-1: through a real Host, work report gives a recurring class its parts and when it was first and last seen', () => {
  const report = cli.run(['work', 'report', '--since', '2000-01-01'])
  assert.equal(report.status, 0, report.stderr)
  const site = JSON.parse(report.stdout).recurringClasses.find((c: { class: string }) => c.class === 'site')
  assert.ok(site, report.stdout)
  assert.ok(Date.parse(site.first) <= Date.parse(site.last), report.stdout)
  assert.ok(Array.isArray(site.parts) && site.parts.length >= 1, report.stdout)
  assert.equal(
    site.parts.reduce((n: number, p: { count: number }) => n + p.count, 0),
    site.count,
  )
})

test("i-38: through a real Host, a Work whose check fails the same way on its base is reported as base-broken and does not count toward the Item's failed Works", async () => {
  const brokenCli = systemCli('system-failure-kinds-broken')
  const brokenHome = brokenCli.home
  const system = (args: string[]) => brokenCli.runAsync(args).done
  try {
    assert.equal((await system(['init'])).status, 0)
    writeFileSync(
      join(brokenHome, 'profiles', 'system', 'cordis.patch.yml'),
      `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        capabilities: [repo.write, develop.implement, tier.standard, research, web.search]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
        models: { standard: sonnet }
        maxConcurrentAttempts: 6
`,
    )
    await brokenCli.start()
    const set = brokenCli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake\n', terminal: true })
    assert.equal(set.status, 0, set.stderr)
    await brokenCli.start()
    const dir = mkdtempSync(join(brokenHome, 'repo-'))
    git(dir, 'init', '--quiet')
    writeFileSync(join(dir, 'README.md'), 'base\n')
    mkdirSync(join(dir, '.system'))
    // Fails the same way on every commit, with digits and the run's own directories in its output: only the base can be to blame.
    writeFileSync(join(dir, '.system', 'checks.yaml'), 'checks:\n  - name: unit\n    run: \'echo "No module named encodings at $PWD $HOME $$" >&2; exit 3\'\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '--quiet', '-m', 'base')
    const workflow = join(brokenHome, 'software-engineering-checks.yaml')
    writeFileSync(
      workflow,
      readFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), 'utf8')
        .replace('uses: integrate.yaml', 'uses: checks.yaml')
        .replace('    with: { event: pull_request }\n', '')
        .replace('integrate.checks, integrate.publish', 'integrate.checks'),
    )
    for (let i = 0; i < 2; i += 1) {
      const task = (await system(['task', 'new', '--text', 'FAKE:edit', '--repo', dir])).stdout.trim().split('\n').at(-1)!
      const ran = await system(['work', 'submit', '--workflow', workflow, '--input', task])
      assert.equal(ran.status, 3, `${ran.stdout}\n${ran.stderr}`)
      const log = (
        JSON.parse((await system(['work', 'show', ran.stdout.trim()])).stdout) as { events: { type: string; verdict?: string; failure?: unknown }[] }
      ).events
      const verdict = log.find((e) => e.type === 'verified' && e.verdict === 'inconclusive')
      assert.deepEqual(verdict?.failure, { kind: 'check', check: 'unit', cause: 'base-broken' })
    }
    const report = await system(['work', 'report', '--since', '2000-01-01'])
    assert.equal(report.status, 0, report.stderr)
    const parsed = JSON.parse(report.stdout)
    assert.equal(parsed.unknownFailures, 0)
    assert.deepEqual(
      parsed.recurringClasses.map((c: { class: string; count: number }) => [c.class, c.count]),
      [['base-broken', 2]],
    )
  } finally {
    await brokenCli.stop()
    rmSync(brokenHome, { recursive: true, force: true })
  }
})
