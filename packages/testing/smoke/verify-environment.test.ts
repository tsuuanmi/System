/**
 * reverify-1 (ADR-0028) through a real Host: a Work held on an `inconclusive` verdict is verified again, once, when the Host
 * starts with another `checkEnv`, and not at the next start in the same environment.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fakeAgent, repo, systemCli } from '../support/cli.ts'
import { git } from '../support/repo.ts'

const cli = systemCli('system-verify-environment')
const home = cli.home
const system = (args: string[]) => cli.runAsync(args).done
const patch = (checkEnv: string) => `- id: runtime-cli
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
- id: verifiers
  config:
    checkEnv: { ${checkEnv} }
`
const profile = () => join(home, 'profiles', 'system', 'cordis.patch.yml')

type Event = { type: string; verdict?: string; environment?: string; reason?: string; caller?: { type: string } }
const events = async (workId: string) => (JSON.parse((await system(['work', 'show', workId])).stdout) as { events: Event[] }).events

before(async () => {
  assert.equal((await system(['init'])).status, 0)
  writeFileSync(profile(), patch('SYSTEM_TEST_ENV: one'))
  await cli.start()
  const set = cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake\n', terminal: true })
  assert.equal(set.status, 0, set.stderr)
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('a Work held inconclusive is verified again once when the Host starts with another checkEnv, not at the next start', async () => {
  // A check the base fails too is inconclusive: the Work is held for the operator.
  const dir = mkdtempSync(join(home, 'repo-'))
  git(dir, 'init', '--quiet')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  mkdirSync(join(dir, '.system'))
  writeFileSync(join(dir, '.system', 'checks.yaml'), 'checks:\n  - name: unit\n    run: "false"\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '--quiet', '-m', 'base')
  const task = (await system(['task', 'new', '--text', 'FAKE:edit', '--repo', dir])).stdout.trim().split('\n').at(-1)!
  // The Software Engineering file without its publish step, as verify.test.ts has it.
  const workflow = join(home, 'software-engineering-checks.yaml')
  writeFileSync(
    workflow,
    readFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), 'utf8')
      .replace('uses: integrate.yaml', 'uses: checks.yaml')
      .replace('    with: { event: pull_request }\n', '')
      .replace('integrate.checks, integrate.publish', 'integrate.checks'),
  )
  const ran = await system(['work', 'submit', '--workflow', workflow, '--input', task])
  assert.equal(ran.status, 3, `${ran.stdout}\n${ran.stderr}`)
  const workId = ran.stdout.trim()
  const verifiedCount = async () => (await events(workId)).filter((e) => e.type === 'verified').length
  assert.equal(await verifiedCount(), 1)

  const settled = async (count: number) => {
    for (let tries = 0; tries < 600 && (await verifiedCount()) < count; tries++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(await verifiedCount(), count)
  }

  await cli.start()
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(await verifiedCount(), 1, 'the same environment: nothing is verified again')

  writeFileSync(profile(), patch('SYSTEM_TEST_ENV: two'))
  await cli.start()
  await settled(2)
  const log = await events(workId)
  const reopened = log.find((e) => e.type === 'reopened')
  assert.equal(reopened?.caller?.type, 'host')
  assert.equal(reopened?.reason, 'verified again by the Host: the check environment changed')
  const environments = log.filter((e) => e.type === 'verified').map((e) => e.environment)
  assert.ok(environments[0] && environments[1] && environments[0] !== environments[1], String(environments))

  await cli.start()
  await new Promise((r) => setTimeout(r, 500))
  assert.equal(await verifiedCount(), 2, 'its new verdict came from this environment: no third run')
})

test('failcount-1: through a real Host, a Work held on an inconclusive verdict adds one failure to work report, not two', async () => {
  const failures = async () =>
    (JSON.parse((await system(['work', 'report', '--since', '2000-01-01'])).stdout) as { recurringFailureRate: { failures: number } }).recurringFailureRate
      .failures
  const before = await failures()
  const dir = mkdtempSync(join(home, 'repo-'))
  git(dir, 'init', '--quiet')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  mkdirSync(join(dir, '.system'))
  writeFileSync(join(dir, '.system', 'checks.yaml'), 'checks:\n  - name: unit\n    run: "false"\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '--quiet', '-m', 'base')
  const task = (await system(['task', 'new', '--text', 'FAKE:edit', '--repo', dir])).stdout.trim().split('\n').at(-1)!
  const workflow = join(home, 'software-engineering-checks-2.yaml')
  writeFileSync(
    workflow,
    readFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), 'utf8')
      .replace('uses: integrate.yaml', 'uses: checks.yaml')
      .replace('    with: { event: pull_request }\n', '')
      .replace('integrate.checks, integrate.publish', 'integrate.checks'),
  )
  const ran = await system(['work', 'submit', '--workflow', workflow, '--input', task])
  assert.equal(ran.status, 3, `${ran.stdout}\n${ran.stderr}`)
  const log = await events(ran.stdout.trim())
  assert.ok(log.some((e) => e.type === 'verified' && e.verdict === 'inconclusive'))
  assert.equal((await failures()) - before, 1)
})
