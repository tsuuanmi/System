/**
 * Item i-14: the bundled Workflow `synthesise`, one checked report from the
 * reports in a Task's context, through a real Host with the test stand-ins.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { withFakes } from '../support/fakes.ts'

const cli = systemCli('system-synthesise', { SYSTEM_OPERATOR_ID: 'tester' })
const home = cli.home
const patch = join(home, 'profiles', 'system', 'cordis.patch.yml')
const log = join(home, 'fake-calls.log')
const FAKES_ON = withFakes({
  workers: ['research.synthesis', 'tier.frontier'],
  verifiers: ['research.citation-check'],
})
const system = (args: string[]) => cli.run(args)
const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])
type View = {
  events: { type: string; stepId?: string; failure?: string; inputs?: Record<string, string> }[]
  state: { status: string; steps: Record<string, { attempts: string[]; outputs: Record<string, string> }> }
}
const show = (workId: string) => JSON.parse(system(['work', 'show', workId]).stdout) as View

let task = ''

before(async () => {
  assert.equal(system(['init']).status, 0)
  writeFileSync(patch, FAKES_ON)
  await cli.start({ env: { SYSTEM_FAKE_LOG: log } })
  const dir = mkdtempSync(join(home, 'q-'))
  const put = (name: string, text: string) => {
    const file = join(dir, name)
    writeFileSync(file, text)
    const id = system(['artifact', 'put', file, '--media-type', 'text/plain']).stdout.trim()
    assert.match(id, /^sha256:/)
    return id
  }
  const ids = [
    put('report-1.md', 'Claim one [s1]\n'),
    put('sources-1.json', '{"answered":"full","sources":[{"id":"s1","url":"https://example.com/a","quote":"q","claims":["c"]}]}\n'),
    put('report-2.md', 'Claim two [s1]\n'),
    put('sources-2.json', '{"answered":"full","sources":[{"id":"s1","url":"https://example.com/b","quote":"q","claims":["c"]}]}\n'),
  ]
  const made = system(['task', 'new', '--text', 'what is a durable work control plane?', ...ids.flatMap((id) => ['--context', id])])
  assert.equal(made.status, 0, made.stderr)
  task = made.stdout.trim().split('\n').at(-1)!
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
})

test('i-14: `--workflow synthesise` on a Task whose context holds two reports with their sources ends succeeded on the citation check; a failing citation check reopens the Worker step once', async () => {
  rmSync(log, { force: true })
  const ran = system(['work', 'submit', '--workflow', 'synthesise', '--input', task])
  assert.equal(ran.status, 0, ran.stderr)
  const record = show(ran.stdout.trim().split('\n')[0]!)
  assert.equal(record.state.status, 'succeeded')
  assert.deepEqual(Object.keys(record.state.steps).sort(), ['accept', 'citations', 'synthesise'])
  assert.deepEqual(Object.keys(record.state.steps.synthesise!.outputs).sort(), ['report', 'sources'])
  assert.equal(record.state.steps.synthesise!.attempts.length, 1)
  assert.equal(record.events.filter((e) => e.type === 'verified').length, 1)

  rmSync(log, { force: true })
  await cli.start({ env: { SYSTEM_FAKE_LOG: log, SYSTEM_FAKE_VERDICT: 'fail' } })
  const failed = system(['work', 'submit', '--workflow', 'synthesise', '--input', task])
  assert.equal(failed.status, 1)
  const again = show(failed.stdout.trim().split('\n')[0]!)
  assert.equal(again.state.steps.synthesise!.attempts.length, 2)
  assert.deepEqual(
    calls().map((line) => line.split(' ')[1]),
    ['synthesise', 'synthesise'],
  )
  const reopened = again.events.findLast((e) => e.type === 'reopened' && e.stepId === 'synthesise')
  assert.ok(reopened?.failure, 'the reopened step carries the failing verdict as `failure`')
})
