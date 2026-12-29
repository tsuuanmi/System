/** Runs the real `apply` of the row on a stand-in store, Artifacts and Work service, where a test says when a Work changes and counts what the row reads. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkView } from '@system/api'
import { workIdOf } from '@system/work'
import { apply, type EvolutionService } from '../src/index.ts'
import type { Run, StepName } from '../src/run.ts'

const answer = {
  verdict: 'go',
  reason: 'a Work failed',
  passage: 'a.ts:3',
  files: ['a.ts'],
  task: { title: 'Mend a', goal: 'Mend it.', constraints: ['Keep b.', 'Keep c.'], acceptance: [{ id: 'mended', requirement: 'It holds.' }] },
}
const GO = `Findings\n\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``
const REVIEW = 'Fine.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none'
const PULL = 'https://github.com/test/project/pull/1'

/** The row with these runs, whose change was judged already. `set` says what the Work of a step is from now on, with its text. */
async function row(t: TestContext, runs: string[], on = true) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const store = new Map<string, Run>(
    runs.map((id) => [
      id,
      { id, finding: 'loops/F1', project: 'repo', task: { title: 'Look', goal: 'Look.' }, began: '2026-12-24T00:00:00.000Z', judged: 'made' },
    ]),
  )
  const works = new Map<string, WorkView>()
  const texts = new Map<string, string>()
  const seen = { reads: 0, redactions: 0, asked: 0, cleaned: [] as string[] }
  const host = {
    works,
    seen,
    state: 'draft',
    onRead: (_result: string) => {},
    set(run: string, step: StepName, status: WorkView['status'], text?: string) {
      const id = workIdOf(`evolution/${run}/${step}`)
      if (text !== undefined) texts.set(`of-${id}`, text)
      works.set(id, {
        id,
        status,
        admittedAt: `2026-12-24T00:00:0${works.has(id) ? [...works.keys()].indexOf(id) : works.size}.000Z`,
        steps: [],
        // The answer of a change is the text of its last review.
        ...(step.startsWith('change')
          ? {
              steps: [{ attempts: [{ status: 'succeeded', ...(status === 'succeeded' ? { output: `of-${id}` } : {}) }] }],
              candidate: { commit: 'made' },
              publication: { number: 1, url: PULL, attempts: [{ outcome: 'opened' }] },
            }
          : status === 'succeeded'
            ? { result: `of-${id}` }
            : {}),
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
  await apply(
    {
      fiber: { uid: 1 },
      storageDomain: {
        open: async () => ({
          table: () => ({
            entries: () => store.entries(),
            get: (id: string) => store.get(id),
            // The first write of a run ends a turn of the event loop later, as that of a real store ends after its call.
            put: async (id: string, run: Run) => {
              if (!store.has(id)) await new Promise((done) => setImmediate(done))
              store.set(id, run)
            },
          }),
          close: async () => {},
        }),
      },
      artifacts: {
        async readText(id: string) {
          seen.reads++
          host.onRead(id)
          const text = texts.get(id)
          if (text === undefined) throw new Error(`the bytes of Artifact ${id} are missing from the attachment store`)
          return { text }
        },
      },
      work: {
        show: (id: string) => works.get(id),
        inspect: async (id: string) => (
          seen.asked++, { ...works.get(id), publication: { ...works.get(id)!.publication, state: host.state, reason: 'no answer' } }
        ),
        facts: () => ({ projects: [{ name: 'repo', pullRequest: { remote: 'origin', base: 'dev' } }] }),
        redaction: async (id: string) => (seen.redactions++, (text: string) => (seen.cleaned.push(`${id} ${text}`), text)),
      },
      effect: (made: () => () => unknown) => {
        dispose = made()
      },
      provide: (_name: string, provided: EvolutionService) => {
        service = provided
      },
    } as unknown as Context,
    { on },
  )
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

  set('e-1', 'check-1', 'succeeded', GO)
  set('e-1', 'change-1', 'running')
  await seconds(1)
  await idle(400, 'running')
  host.state = 'unknown'
  set('e-1', 'change-1', 'succeeded', REVIEW)
  await seconds(1)
  await idle(299, 'ready', /does not say whether the pull request .* is open: no answer/)
  host.state = 'draft'
  await seconds(1)
  await idle(299, 'ready')
  const { asked } = seen
  await seconds(1)
  assert.equal(seen.asked, asked + 1, 'after five minutes the git host is asked again')
  assert.deepEqual([seen.reads, seen.redactions], [2, 1])
  assert.ok(seen.cleaned.some((text) => text.endsWith(' Keep b.')))
  assert.deepEqual(
    seen.cleaned.filter((text, at) => seen.cleaned.indexOf(text) !== at),
    [],
    'these were redacted more than once',
  )
})

test('a run whose pull request was merged or closed while its change ran ends so, also when the last review would stop it, and is not stopped while the git host does not say', async (t) => {
  for (const [state, expected, why] of [
    ['merged', 'merged', /is merged$/],
    ['closed', 'closed', /is closed$/],
    ['draft', 'stopped', /names 1 test/],
    ['unknown', 'waiting', /does not say whether the pull request .* is open/],
  ] as const) {
    await t.test(state, async (t) => {
      const { host, set, seconds, list } = await row(t, ['e-1'])
      set('e-1', 'check-1', 'succeeded', GO)
      set('e-1', 'change-1', 'running')
      await seconds(1)
      host.state = state
      set('e-1', 'change-1', 'succeeded', REVIEW.replace('weakened=0', 'weakened=1'))
      await seconds(1)
      const [run] = await list()
      assert.equal(run!.state, expected, run!.reason)
      assert.match(run!.reason ?? '', why)
    })
  }
})

test('a change that ends while the text of the check is read is seen with its text at the next turn', async (t) => {
  const { host, set, seconds, list } = await row(t, ['e-1'])
  const check = set('e-1', 'check-1', 'succeeded', GO)
  set('e-1', 'change-1', 'running')
  host.onRead = (result) => {
    if (result === check) set('e-1', 'change-1', 'succeeded', REVIEW)
  }
  await seconds(2)
  const [run] = await list()
  assert.deepEqual(
    [run!.state, run!.reason, run!.steps.at(-1)],
    ['ready', undefined, { step: 'change-1', work: workIdOf('evolution/e-1/change-1'), status: 'succeeded' }],
  )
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

test('of five runs started at once, with constraints or without, three are taken and two are refused, and constraints that do not fit are refused by their name', async (t) => {
  const { begin, list } = await row(t, [])
  const start = (at: number, more: object) =>
    begin({
      project: 'repo',
      finding: `loops/F${at}`,
      task: { title: 'Look', goal: 'Look.', decides: 'Whether to change it.', evidence: 'A line of the source.', ...more },
    })
  for (const [constraints, why] of [
    ['Be brief.', 'constraints: not a list'],
    [null, 'constraints: not a list'],
    [['Be brief.', 1], 'constraints[1]: not a text'],
  ]) {
    await assert.rejects(start(1, { constraints }), { code: 'refused', message: `task: it does not fit investigate: ${why}` })
  }
  const started = await Promise.allSettled([{ constraints: ['Be brief.'] }, { constraints: [] }, {}, {}, {}].map((more, at) => start(at + 1, more)))
  assert.deepEqual(
    started.map((one) => one.status),
    ['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected'],
  )
  for (const one of started.slice(3)) assert.match(String((one as PromiseRejectedResult).reason), /3 runs are open/)
  assert.equal((await list()).length, 3)
})
