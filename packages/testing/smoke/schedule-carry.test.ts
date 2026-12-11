/**
 * Item smoke-1: `system items carry --schedule <file>` through a real Host with the `fakes` row: a Pass from a
 * Schedule file sends one notifier line, `--check` on the healthy path is silent (exit 0), and a Pass that only skips
 * sends nothing (exit 0).
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { stringify } from 'yaml'
import { fakeAgent, systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'
import { gitIn } from '../support/repo.ts'

const cli = systemCli('system-schedule-carry', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
const log = join(home, 'fake-calls.log')
const sent = join(home, 'notified.log')
// One real-runtime Account that can start (a stub command and a stored token), so `--check` sees an Account that is free.
const ACCOUNTS = `- id: runtime-cli
  config:
    $patch: replace
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        capabilities: [develop.implement]
        command: ${fakeAgent}
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
`
const FAKES_ON =
  ACCOUNTS +
  withFakes({
    workers: ['repo.write', 'develop.implement', 'tier.standard'],
    verifiers: ['code.required-checks'],
    effects: ['git.publish'],
  })
const notifier = { SYSTEM_SCHEDULE_NOTIFY_COMMAND: `printf '%s\\n' "$1" >> ${sent}` }
const system = (args: string[], env: Record<string, string> = {}) => cli.run(args, { env: { ...notifier, ...env } })
const lines = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [])

function repository(name: string, id: string, title: string): string {
  const dir = mkdtempSync(join(home, `${name}-`))
  const git = (...args: string[]) => gitIn(dir, args)
  git('init', '--quiet', '-b', 'dev')
  writeFileSync(join(dir, 'README.md'), 'Aim: smoke test\n')
  mkdirSync(join(dir, '.system', 'items'), { recursive: true })
  writeFileSync(
    join(dir, '.system', 'items', `${id}.yaml`),
    stringify({
      id,
      title,
      goal: `Carry out ${id}`,
      anchors: [{ path: 'README.md', excerpt: 'Aim:' }],
      files: [{ path: 'README.md', why: 'smoke test' }],
      tests: [{ path: `tests/${id}.test.ts`, name: id }],
      entryNone: 'smoke test',
      doneWhen: [{ text: 'it passes' }],
    }),
  )
  mkdirSync(join(dir, 'workflows'), { recursive: true })
  git('add', '.')
  git('commit', '--quiet', '-m', 'init')
  return dir
}

const schedule = (name: string, repo: string) => {
  const file = join(home, `${name}.yaml`)
  writeFileSync(file, `kind: items\nrepositories: [${repo}]\nat: daily\n`)
  return file
}

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  writeFileSync(patch, FAKES_ON)
  await cli.start()
  assert.equal(cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake-token\n', terminal: true }).status, 0)
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test("split-8: the Pass code is @system/schedule's, not the thin client's", () => {
  const lib = (name: string, file: string) => existsSync(join(import.meta.dirname, '..', '..', name, 'lib', file))
  assert.ok(lib('schedule', 'pass.js') && lib('schedule', 'carry.js') && lib('schedule', 'schedule.js'))
  assert.ok(!lib('cli', 'pass.js') && !lib('cli', 'carry.js') && !lib('cli', 'schedule.js'))
})

test('smoke-1: a Pass from a Schedule file runs the Item with the stub Worker and sends one line', () => {
  const repo = repository('pass', 's-1', 'Ready item')
  rmSync(log, { force: true })
  rmSync(sent, { force: true })
  const res = system(['items', 'carry', '--schedule', schedule('pass', repo)])
  assert.match(res.stdout.trim(), /^sha256:[0-9a-f]{64}$/, res.stderr)
  assert.deepEqual(
    lines(log).map((l) => l.split(' ')[1]),
    ['implement'],
  )
  const sentLines = lines(sent)
  assert.equal(sentLines.length, 1)
  assert.match(
    sentLines[0]!,
    new RegExp(`^\\d{4}-\\d\\d-\\d\\d ${repo.split('/').pop()}: merged \\d+, held \\d+, failed \\d+, skipped 0, report sha256:[0-9a-f]{64}$`),
  )
  assert.match(sentLines[0]!, /merged 1|failed 1|held 1/)
})

test('smoke-1: --check on the healthy path is silent and exits 0', () => {
  const repo = repository('healthy', 'h-1', 'Ready item')
  rmSync(sent, { force: true })
  const res = system(['items', 'carry', '--schedule', schedule('healthy', repo), '--check'])
  assert.deepEqual({ status: res.status, stdout: res.stdout, stderr: res.stderr }, { status: 0, stdout: '', stderr: '' })
  assert.deepEqual(lines(sent), [])
})

test('smoke-1: a Pass that only skips exits 0 and sends nothing', async () => {
  // An Item with two failed Works is skipped by the next Pass; the stub Worker fails its implement step.
  await cli.start({ env: { SYSTEM_FAKE_LOG: log, SYSTEM_FAKE_FAIL: 'implement' } })
  const repo = repository('skip', 'k-1', 'Always fails')
  const file = schedule('skip', repo)
  let res = system(['items', 'carry', '--schedule', file])
  for (let i = 0; i < 3 && !/skipping k-1/.test(res.stderr); i += 1) res = system(['items', 'carry', '--schedule', file])
  assert.match(res.stderr, /skipping k-1: Item k-1 already has \d+ failed Works/)
  rmSync(log, { force: true })
  rmSync(sent, { force: true })
  res = system(['items', 'carry', '--schedule', file])
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stderr, /skipping k-1/)
  assert.deepEqual(lines(sent), [])
  assert.deepEqual(lines(log), [])
})
