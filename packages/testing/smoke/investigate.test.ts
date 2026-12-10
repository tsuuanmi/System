/**
 * Item i-6: the bundled Workflow `investigate`, one web search report with its
 * sources and no check, through a real Host with the test stand-ins.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'

const cli = systemCli('system-investigate', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
const log = join(home, 'fake-calls.log')
const FAKES_ON = withFakes({
  workers: ['repo.write', 'develop.implement', 'research', 'web.search', 'tier.standard'],
  verifiers: ['code.required-checks', 'research.citation-check'],
  effects: ['git.publish'],
})
const system = (args: string[]) => cli.run(args)
const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])
type View = { events: { type: string }[]; state: { status: string; steps: Record<string, { attempts: string[]; outputs: Record<string, string> }> } }
const show = (workId: string) => JSON.parse(system(['work', 'show', workId]).stdout) as View

let input = ''

before(async () => {
  assert.equal(system(['init']).status, 0)
  writeFileSync(patch, FAKES_ON)
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })
  const task = join(mkdtempSync(join(home, 'q-')), 'question.txt')
  writeFileSync(task, 'what is a durable work control plane?\n')
  input = system(['artifact', 'put', task, '--media-type', 'text/plain']).stdout.trim()
  assert.match(input, /^sha256:/)
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('i-6: `--workflow investigate` ends succeeded with a report and its sources by one Worker attempt and no verdict; without web.search it is refused at admission', async () => {
  rmSync(log, { force: true })
  const ran = system(['work', 'submit', '--workflow', 'investigate', '--input', input])
  assert.equal(ran.status, 0, ran.stderr)
  const workId = ran.stdout.trim().split('\n')[0]!
  const record = show(workId)
  assert.equal(record.state.status, 'succeeded')
  assert.deepEqual(Object.keys(record.state.steps), ['investigate'])
  const step = record.state.steps.investigate!
  assert.deepEqual(Object.keys(step.outputs).sort(), ['report', 'sources'])
  assert.equal(step.attempts.length, 1)
  assert.deepEqual(
    calls().map((line) => line.split(' ')[1]),
    ['investigate'],
  )
  assert.ok(
    record.events.every((e) => e.type !== 'verified'),
    'no Verdict',
  )
  assert.equal(system(['work', 'replay', workId]).status, 0)

  writeFileSync(patch, '[]\n')
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })
  const refused = system(['work', 'submit', '--workflow', 'investigate', '--input', input])
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /needs Worker capability web.search, which no enabled Worker provides/)
})
