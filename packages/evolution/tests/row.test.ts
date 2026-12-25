/** Runs the real `apply` of the row on a stand-in store, Artifacts and Work service, where a test says when a Work changes and counts what the row reads. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkView } from '@system/api'
import { workIdOf } from '@system/work'
import { apply, type EvolutionService } from '../src/index.ts'
import type { Run, StepName } from '../src/run.ts'

const answer = { verdict: 'go', reason: 'a Work failed', passage: 'a.ts:3', files: ['a.ts'], task: { title: 'Mend a', goal: 'Mend it.', constraints: ['Keep b.', 'Keep c.'], acceptance: [{ id: 'mended', requirement: 'It holds.' }] } }
const GO = `Findings\n\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``
const REVIEW = 'Fine.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none'
const PULL = 'https://github.com/test/project/pull/1'

/** The row with these runs. `set` says what the Work of a step is from now on, with its text. */
async function row(t: TestContext, runs: string[], on = true) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const store = new Map<string, Run>(runs.map((id) => [id, { id, finding: 'loops/F1', project: 'repo', task: { title: 'Look', goal: 'Look.' }, began: '2026-12-24T00:00:00.000Z' }]))
  const works = new Map<string, WorkView>()
  const texts = new Map<string, string>()
  const seen = { reads: 0, redactions: 0, asked: 0, published: 0, facts: 0, cleaned: [] as string[] }
  const host = {
    works, seen, state: 'draft', repository: '', onRead: (_result: string) => {},
    set(run: string, step: StepName, status: WorkView['status'], text?: string) {
      const id = workIdOf(`evolution/${run}/${step}`)
      if (text !== undefined) texts.set(`of-${id}`, text)
      works.set(id, {
        id, status, admittedAt: `2026-12-24T00:00:0${works.has(id) ? [...works.keys()].indexOf(id) : works.size}.000Z`, steps: [], ...(status === 'succeeded' ? { result: `of-${id}` } : {}),
        ...(step.startsWith('change') ? { candidate: { commit: 'made' }, publication: { number: 1, url: PULL, attempts: [{ outcome: 'opened' }] } } : {}),
        ...(step.startsWith('review') ? { reviews: { head: 'made' } } : {}),
      } as unknown as WorkView)
      return `of-${id}`
    },
    async seconds(count: number) {
      for (; count > 0; count--) {
        t.mock.timers.tick(1_000)
        await new Promise((done) => setImmediate(done))
      }
    },
  }
  let service!: EvolutionService
  let dispose!: () => unknown
  await apply({
    fiber: { uid: 1 },
    storageDomain: { open: async () => ({ table: () => ({ entries: () => store.entries(), get: (id: string) => store.get(id),
        // The first write of a run ends a turn of the event loop later, as that of a real store ends after its call.
        put: async (id: string, run: Run) => { if (!store.has(id)) await new Promise((done) => setImmediate(done)); store.set(id, run) } }), close: async () => {} }) },
    artifacts: { async readText(id: string) {
      seen.reads++
      host.onRead(id)
      const text = texts.get(id)
      if (text === undefined) throw new Error(`the bytes of Artifact ${id} are missing from the attachment store`)
      return { text }
    } },
    work: {
      show: (id: string) => works.get(id),
      inspect: async (id: string) => (seen.asked++, { ...works.get(id), publication: { ...works.get(id)!.publication, state: host.state, reason: 'no answer' } }),
      facts: () => (seen.facts++, { projects: [{ name: 'repo', path: host.repository, pullRequest: { remote: 'origin', base: 'dev' } }] }),
      // As the Host does it: a failed try is written to the record of the Work.
      publish: async (id: string) => {
        seen.published++
        const view = works.get(id)!
        works.set(id, { ...view, publication: { ...view.publication, attempts: [...view.publication!.attempts, { outcome: 'failed', reason: `try ${seen.published}` }] } } as WorkView)
        return works.get(id)
      },
      redaction: async (id: string) => (seen.redactions++, (text: string) => (seen.cleaned.push(`${id} ${text}`), text)),
    },
    effect: (made: () => () => unknown) => { dispose = made() },
    provide: (_name: string, provided: EvolutionService) => { service = provided },
  } as unknown as Context, { on })
  t.after(() => dispose())
  service.start()
  return { ...host, host, begin: service.begin, list: async () => (await service.list({ limit: 20 })).runs }
}

test('a run that waits, is ready or has a step running reads, parses and redacts nothing again until five minutes have passed or one of its Works has changed', async (t) => {
  const { host, seen, set, seconds, list } = await row(t, ['e-1'])
  const parse = t.mock.method(JSON, 'parse')
  const done = () => ({ reads: seen.reads, redactions: seen.redactions, cleaned: seen.cleaned.length, asked: seen.asked, parsed: parse.mock.callCount() })
  /** Of this many seconds none makes the row do anything, and neither does a client that lists the runs. */
  const idle = async (count: number, state: string, why?: RegExp) => {
    const before = done()
    await seconds(count)
    const [run] = await list()
    assert.equal(run!.state, state, run!.reason)
    if (why) assert.match(run!.reason ?? '', why)
    else assert.equal(run!.reason, undefined)
    assert.deepEqual(done(), before)
  }

  host.state = 'unknown'
  set('e-1', 'check-1', 'succeeded', GO)
  set('e-1', 'change-1', 'succeeded', 'Made.')
  await seconds(1)
  await idle(298, 'waiting', /does not say whether the pull request .* is open: no answer/)
  set('e-1', 'review-1', 'running')
  await seconds(1)
  await idle(400, 'running')
  host.state = 'draft'
  set('e-1', 'review-1', 'succeeded', REVIEW)
  await seconds(1)
  await idle(299, 'ready')
  const { asked } = seen
  await seconds(1)
  assert.equal(seen.asked, asked + 1, 'after five minutes the git host is asked again')
  assert.deepEqual([seen.reads, seen.redactions], [3, 3])
  assert.ok(seen.cleaned.some((text) => text.endsWith(' Keep b.')))
  assert.deepEqual(seen.cleaned.filter((text, at) => seen.cleaned.indexOf(text) !== at), [], 'these were redacted more than once')
})

test('a run whose pull request was merged or closed while a review ran ends so, also when that review would stop it, and is not stopped while the git host does not say', async (t) => {
  for (const [state, expected, why] of [
    ['merged', 'merged', /is merged$/], ['closed', 'closed', /is closed$/], ['draft', 'stopped', /names 1 test/], ['unknown', 'waiting', /does not say whether the pull request .* is open/],
  ] as const) {
    await t.test(state, async (t) => {
      const { host, set, seconds, list } = await row(t, ['e-1'])
      set('e-1', 'check-1', 'succeeded', GO)
      set('e-1', 'change-1', 'succeeded', 'Made.')
      set('e-1', 'review-1', 'running')
      await seconds(1)
      host.state = state
      set('e-1', 'review-1', 'succeeded', REVIEW.replace('weakened=0', 'weakened=1'))
      await seconds(1)
      const [run] = await list()
      assert.equal(run!.state, expected, run!.reason)
      assert.match(run!.reason ?? '', why)
    })
  }
})

test('a failed publication pauses the run for five minutes, and the third ends it at once', async (t) => {
  const { host, works, seen, set, seconds, list } = await row(t, ['e-1'])
  const dir = mkdtempSync(join(tmpdir(), 'system-evolution-row-'))
  const { PATH } = process.env
  t.after(() => {
    process.env.PATH = PATH
    rmSync(dir, { recursive: true, force: true })
  })
  // No pull request is open.
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin', 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 })
  process.env.PATH = `${join(dir, 'bin')}:${PATH}`
  for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', 'https://github.com/test/project.git']]) assert.equal(spawnSync('git', args, { cwd: dir }).status, 0)
  host.repository = dir
  /** What the run says after its next try; no second passes for the row meanwhile. */
  const after = async (reason: string) => {
    for (const end = performance.now() + 120_000; ; await new Promise((done) => setTimeout(done, 20))) {
      const [run] = await list()
      if (run!.reason?.endsWith(reason) && run!.state !== 'running') return run!
      assert.ok(performance.now() < end, `the run stayed ${JSON.stringify(run)}`)
    }
  }
  set('e-1', 'check-1', 'succeeded', GO)
  const change = workIdOf('evolution/e-1/change-1')
  set('e-1', 'change-1', 'succeeded', 'Made.')
  // The Host itself made the first try.
  works.set(change, { ...works.get(change)!, publication: { attempts: [{ outcome: 'failed', reason: 'try 0' }] } } as unknown as WorkView)
  await seconds(1)
  assert.equal((await after('try 1')).state, 'waiting')
  // Each look of the run asks for the Project before anything that takes real time.
  const { facts } = seen
  await seconds(299)
  assert.deepEqual([seen.facts - facts, seen.published], [0, 1], 'it is left alone')
  await seconds(1)
  assert.equal((await after('try 2')).state, 'stopped')
})

test('a review that ends while the text of an earlier step is read is seen with its text at the next turn', async (t) => {
  const { host, set, seconds, list } = await row(t, ['e-1'])
  set('e-1', 'check-1', 'succeeded', GO)
  const change = set('e-1', 'change-1', 'succeeded', 'Made.')
  set('e-1', 'review-1', 'running')
  host.onRead = (result) => { if (result === change) set('e-1', 'review-1', 'succeeded', REVIEW) }
  await seconds(2)
  const [run] = await list()
  assert.deepEqual([run!.state, run!.reason, run!.steps.at(-1)], ['ready', undefined, { step: 'review-1', work: workIdOf('evolution/e-1/review-1'), status: 'succeeded' }])
})

test('a run with a text whose bytes are missing says so, and the others are listed', async (t) => {
  for (const on of [true, false]) {
    await t.test(`the row is ${on ? 'on' : 'off'}`, async (t) => {
      const { set, seconds, list } = await row(t, ['e-1', 'e-2'], on)
      set('e-1', 'check-1', 'succeeded')
      set('e-2', 'check-1', 'running')
      for (const turns of [0, 1]) {
        await seconds(turns)
        const [broken, other] = await list()
        assert.deepEqual([broken!.run, broken!.state, other!.run, other!.state], ['e-1', 'waiting', 'e-2', on ? 'running' : 'waiting'])
        assert.match(broken!.reason ?? '', /^the bytes of Artifact .* are missing/)
      }
    })
  }
})

test('of five runs started at once, three are taken and two are refused', async (t) => {
  const { begin, list } = await row(t, [])
  const started = await Promise.allSettled([1, 2, 3, 4, 5].map((at) => begin({ project: 'repo', finding: `loops/F${at}`, task: { title: 'Look', goal: 'Look.', decides: 'Whether to change it.', evidence: 'A line of the source.' } })))
  assert.deepEqual(started.map((one) => one.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected'])
  for (const one of started.slice(3)) assert.match(String((one as PromiseRejectedResult).reason), /3 runs are open/)
  assert.equal((await list()).length, 3)
})
