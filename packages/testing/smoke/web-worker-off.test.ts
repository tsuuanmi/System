/**
 * WW2a: System without the web Runtime. The `runtime-web` row is off (the bundle's
 * default) and the profile still runs its main path on the fake Runtimes: a
 * Software Engineering Work and a Brainstorm. With the row off there are no `web`
 * Accounts (ADR-0018 decision 3: disabling a Runtime's row removes its Accounts); nothing of the web package is loaded.
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fakeAgent, repo, systemCli } from '../support/cli.ts'
import { gitIn } from '../support/repo.ts'

/** A deterministic public page the citation verifier fetches, in its own process (the test blocks in spawnSync while the Host fetches). */
const SITE = `
const { createServer } = require('node:http')
createServer((req, res) => {
  res.writeHead(req.url === '/article' ? 200 : 404, { 'content-type': 'text/html' })
  res.end(req.url === '/article' ? '<p>System <i>verifies</i> citations exactly.</p>' : 'gone')
}).listen(0, '127.0.0.1', function () { console.log(this.address().port) })
`
let server: ChildProcess
let site = ''

const cli = systemCli('system-web-off')
const { home } = cli
const system = (args: string[], input?: string) => cli.run(args, { input })

const yaml = createRequire(join(repo, 'packages', 'work', 'package.json'))('yaml') as { parse(text: string, options: { logLevel: 'error' }): unknown }
const bundle = yaml.parse(readFileSync(join(repo, 'packages', 'bundle', 'cordis.patch.yml'), 'utf8'), { logLevel: 'error' }) as {
  insert: { id: string; disabled?: boolean; config?: { accounts?: { ref: string; capabilities?: string[] }[] } }[]
}[]
const row = (id: string) => bundle[0]!.insert.find((r) => r.id === id)!

/** The Software Engineering file without its publish step (packages/testing/smoke/publish.test.ts covers the whole file). */
const SE = join(home, 'software-engineering-checks.yaml')
writeFileSync(
  SE,
  readFileSync(join(repo, 'packages', 'workflows', 'develop.yaml'), 'utf8')
    .replace('uses: integrate.yaml', 'uses: checks.yaml')
    .replace('    with: { event: pull_request }\n', '')
    .replace('integrate.checks, integrate.publish', 'integrate.checks'),
)
writeFileSync(join(home, 'checks.yaml'), readFileSync(join(repo, 'packages', 'workflows', 'verify.yaml')))

/** The profile patch: these Accounts and the citation verifier allowed to fetch the local page. No runtime-web row, no replacement Worker registry. */
const patchOf = (accounts: object[]) =>
  `- id: runtime-cli\n  config: ${JSON.stringify({ $patch: 'replace', accounts })}\n- id: verifiers\n  config:\n    citationInternalHosts: [127.0.0.1]\n`

before(async () => {
  assert.equal(system(['init']).status, 0)
  // The bundle's accounts on the fake CLI. No patch touches the runtime-web row.
  const accounts = row('runtime-cli').config!.accounts!.map((a) => ({ ...a, command: fakeAgent }))
  server = spawn(process.execPath, ['-e', SITE], { stdio: ['ignore', 'pipe', 'inherit'] })
  site = `http://127.0.0.1:${await new Promise<string>((r) => server.stdout!.once('data', (d) => r(String(d).trim())))}`
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), patchOf(accounts))
  mkdirSync(join(home, 'system', 'codex', '1'), { recursive: true })
  writeFileSync(join(home, 'system', 'codex', '1', 'auth.json'), '{}')
  await cli.start()
  assert.equal(cli.run(['credentials', 'set', 'CLAUDE_CODE_OAUTH_TOKEN'], { input: 'fake-token\n', terminal: true }).status, 0)
  await cli.start()
})

after(async () => {
  await cli.stop()
  server.kill()
  rmSync(home, { recursive: true, force: true })
})

test('the runtime-web row is off in the bundle', () => {
  assert.equal(row('runtime-web').disabled, true)
})

test('system workers lists no web account while the row is off; the CLI accounts are available', () => {
  const out = system(['workers'])
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /registered: claude-code\/1, codex\/1\n/)
  assert.doesNotMatch(out.stdout, /web\//)
  assert.match(out.stdout, /claude-code\/1\s+available.*\(claude-code\)\n/, 'the runtime ends each account line: packages/runtime-web/bin/web-canary reads it')
})

test('login, the remote viewer and recheck of a web ref are refused: no such Account', () => {
  writeFileSync(join(home, 'cookies.json'), '[]')
  for (const args of [
    ['workers', 'login', 'web/chatgpt/1', '--cookies', join(home, 'cookies.json')],
    ['workers', 'login', 'web/chatgpt/1', '--remote'],
    ['workers', 'recheck', 'web/chatgpt/1'],
  ]) {
    // A human's commands: a pseudo-terminal, which merges stderr into stdout (ADR-0011).
    const ran = cli.run(args, { terminal: true })
    assert.equal(ran.status, 1)
    assert.match(ran.stdout, /web\/chatgpt\/1/)
  }
})

test('a Software Engineering Work runs on the fake Runtime', { timeout: 120_000 }, () => {
  const repository = mkdtempSync(join(home, 'repo-'))
  const git = (...args: string[]) => gitIn(repository, args)
  git('init', '--quiet')
  writeFileSync(join(repository, 'README.md'), 'base\n')
  mkdirSync(join(repository, '.system'))
  writeFileSync(join(repository, '.system', 'checks.yaml'), 'checks:\n  - name: note-exists\n    run: test -f NOTE.md\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'base')
  const task = system(['task', 'new', '--text', 'FAKE:edit', '--repo', repository])
  assert.equal(task.status, 0, task.stderr)
  const ran = system(['work', 'submit', '--workflow', SE, '--input', task.stdout.trim().split('\n').at(-1)!])
  assert.equal(ran.status, 0, ran.stderr)
  const record = JSON.parse(system(['work', 'show', ran.stdout.trim()]).stdout) as { state: { status: string } }
  assert.equal(record.state.status, 'succeeded')
})

type Workers = { registered: string[]; accounts: { ref: string; capabilities: string[]; abilities?: string[] }[] }
type Record = {
  events: { type: string; stepId?: string; selected?: string; verdict?: string; verdictId?: string }[]
  state: { status: string; criteria: { [k: string]: string }; steps: { [k: string]: { outputs: { [k: string]: string } } } }
}
const workers = () => JSON.parse(system(['workers', '--json']).stdout) as Workers
const show = (id: string) => JSON.parse(system(['work', 'show', id]).stdout) as Record
const artifact = (id: string) => JSON.parse(system(['artifact', 'show', id]).stdout) as { envelope: { kind: string; content: { [k: string]: unknown } } }
const question = (text: string) => system(['task', 'new', '--text', text]).stdout.trim().split('\n').at(-1)!
const cite = () => `FAKE:outputs FAKE:cite=${site}/article`
const dispatched = (record: Record) => record.events.filter((e) => e.type === 'dispatched').map((e) => [e.stepId, e.selected])

test('cliweb-1: research is admitted, dispatched to Claude Code and citation-checked through a real Host with runtime-web off', { timeout: 120_000 }, () => {
  assert.equal(row('runtime-web').disabled, true)
  const view = workers()
  assert.ok(!view.registered.some((r) => r.startsWith('web/')))
  const claude = view.accounts.find((a) => a.ref === 'claude-code/1')!
  assert.ok(claude.capabilities.includes('web.search'), 'workers --json lists the capability admission and dispatch use')
  assert.ok(!view.accounts.find((a) => a.ref === 'codex/1')!.capabilities.includes('web.search'))
  const ran = system(['work', 'submit', '--workflow', 'research', '--input', question(cite())])
  assert.equal(ran.status, 0, ran.stderr)
  const workId = ran.stdout.trim().split('\n')[0]!
  const record = show(workId)
  assert.equal(record.state.status, 'succeeded')
  assert.deepEqual(
    dispatched(record).filter(([step]) => step === 'investigate'),
    [['investigate', 'claude-code/1']],
  )
  for (const slot of ['report', 'sources']) assert.equal(artifact(record.state.steps.investigate!.outputs[slot]!).envelope.kind, 'file', slot)
  const verified = record.events.filter((e) => e.type === 'verified').at(-1)!
  assert.equal(verified.verdict, 'pass')
  assert.equal(artifact(record.state.criteria.citations!).envelope.content.name, 'citations-v5')
  assert.equal(artifact(verified.verdictId!).envelope.content.subject, record.state.steps.investigate!.outputs.sources)
  assert.equal(system(['work', 'replay', workId]).status, 0)
})

test('cliweb-1: investigate and research-lanes run with CLI Role and Tier grants and runtime-web off', { timeout: 180_000 }, async () => {
  const granted = row('runtime-cli').config!.accounts!.map((a) => ({ ...a, command: fakeAgent }))
  for (const a of granted) if (a.ref === 'claude-code/1') a.capabilities = [...a.capabilities!, 'research.lane']
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), patchOf(granted))
  await cli.start()
  assert.ok(
    workers()
      .accounts.find((a) => a.ref === 'claude-code/1')!
      .capabilities.includes('research.lane'),
  )
  const input = question(cite())
  const investigated = system(['work', 'submit', '--workflow', 'investigate', '--input', input])
  assert.equal(investigated.status, 0, investigated.stderr)
  const one = show(investigated.stdout.trim().split('\n')[0]!)
  assert.equal(one.state.status, 'succeeded')
  assert.ok(
    one.events.every((e) => e.type !== 'verified'),
    'investigate has no verifier',
  )
  const lanes = system(['work', 'submit', '--workflow', 'research-lanes', '--input', input])
  assert.equal(lanes.status, 0, lanes.stderr)
  const record = show(lanes.stdout.trim().split('\n')[0]!)
  assert.equal(record.state.status, 'succeeded')
  assert.deepEqual(
    record.events.filter((e) => e.type === 'verified').map((e) => [e.stepId, e.verdict]),
    [
      ['citations-a', 'pass'],
      ['citations-b', 'pass'],
      ['citations', 'pass'],
    ],
  )
  const work = dispatched(record).filter(([step]) => ['lane-a', 'lane-b', 'synthesis'].includes(step!))
  assert.equal(work.length, 3)
  for (const [, ref] of work) assert.equal(ref, 'claude-code/1')
  // No eligible search Account: admission refuses.
  writeFileSync(join(home, 'profiles', 'system', 'cordis.patch.yml'), patchOf(granted.filter((a) => a.ref !== 'claude-code/1')))
  await cli.start()
  const refused = system(['work', 'submit', '--workflow', 'research', '--input', input])
  assert.equal(refused.status, 1)
  assert.match(refused.stderr + refused.stdout, /web\.search/)
})
