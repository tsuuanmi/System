/**
 * A wait that watches progress is not cut while the progress continues (operator rule, intent 207bc2d27ebf): the answer's
 * idle limit restarts on running, new text and new turns, and only the backstop ends it; a page that is still loading keeps
 * `waitFor` going. Fake clocks and a fake page: nothing waits for real time, no browser starts.
 */
import assert from 'node:assert/strict'
import { afterEach, describe, it, mock } from 'node:test'
import type { Page } from 'patchright-core'
import { ProviderError } from '../src/driver/core/errors.ts'
import { shippedMap } from '../src/driver/driver.ts'
import { Procedures } from '../src/driver/procedures.ts'
import { UiEngine } from '../src/driver/ui-ops/engine.ts'

const fakePage = { on: () => {}, off: () => {}, removeListener: () => {}, isClosed: () => false } as unknown as Page

/** Let every pending promise run, then move the fake clock. */
async function advance(ms: number): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve))
  mock.timers.tick(ms)
}

/** Drive `run` on the fake clock, `step` ms at a time, until it settles or `limit` ms have passed. */
async function drive<T>(run: Promise<T>, step: number, limit: number): Promise<T> {
  let settled = false
  void run.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  for (let elapsed = 0; !settled && elapsed < limit; elapsed += step) await advance(step)
  assert.ok(settled, `still waiting after ${limit} ms of fake time`)
  return run
}

describe('waitForAnswer: the idle limit restarts on progress, the backstop does not', () => {
  afterEach(() => mock.timers.reset())

  /** Procedures on the shipped map with its page-reading parts replaced by what `script` says at each poll. */
  function procedures(
    settings: { answerTimeoutMs: number; answerBackstopMs: number },
    script: (poll: number) => { turns: number; text: string; running: boolean },
  ) {
    const map = shippedMap()
    const p = new Procedures(fakePage, { ...map, settings: { ...map.settings, answerPollMs: 100, answerStableMs: 300, ...settings } })
    let poll = 0
    let now = script(0)
    const engine = p.engine as unknown as Record<string, unknown>
    engine.count = async () => {
      now = script(poll++)
      return now.turns
    }
    engine.state = async (id: string) => (id === map.answer.running ? now.running : id === map.answer.done)
    engine.stateIn = async () => false
    const inner = p as unknown as Record<string, unknown>
    inner.container = async () => ({})
    inner.textOf = async () => now.text
    return p
  }

  it('is not cut while the text keeps changing, though the whole wait is longer than the idle limit', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    // 40 polls of 100 ms with new text each time: 4 s, four times the 1 s idle limit; then the text holds and the answer is done.
    const p = procedures({ answerTimeoutMs: 1000, answerBackstopMs: 60_000 }, (poll) => ({ turns: 1, text: `text ${Math.min(poll, 40)}`, running: false }))
    const result = await drive(p.waitForAnswer({ turns: 0, userTurns: 1 }), 100, 20_000)
    assert.equal(result.status, 'ok')
  })

  it('is not cut while the answer is running, and ends when it stops moving for the idle limit', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    const p = procedures({ answerTimeoutMs: 1000, answerBackstopMs: 600_000 }, (poll) => ({ turns: 1, text: 'thinking', running: poll < 50 }))
    const result = await drive(p.waitForAnswer({ turns: 0, userTurns: 1 }), 100, 20_000)
    // Running for 5 s, then finished with its text holding: an answer, not a timeout.
    assert.equal(result.status, 'ok')
  })

  it('ends when nothing moves for the idle limit', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    const p = procedures({ answerTimeoutMs: 1000, answerBackstopMs: 600_000 }, () => ({ turns: 0, text: '', running: false }))
    const result = await drive(p.waitForAnswer({ turns: 0, userTurns: 1 }), 100, 20_000)
    assert.equal(result.status, 'unknown')
    assert.match(result.reason!, /nothing moved for 1000 ms/)
  })

  it('ends at the backstop even while progress continues', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    const p = procedures({ answerTimeoutMs: 1000, answerBackstopMs: 5000 }, (poll) => ({ turns: 1, text: `text ${poll}`, running: true }))
    const result = await drive(p.waitForAnswer({ turns: 0, userTurns: 1 }), 100, 20_000)
    assert.equal(result.status, 'unknown')
    assert.match(result.reason!, /backstop of 5000 ms/)
  })
})

describe('waitFor: a page still loading is progress', () => {
  afterEach(() => mock.timers.reset())

  function engine(holdsAfter: number) {
    const e = new UiEngine(fakePage, shippedMap())
    let polls = 0
    ;(e as unknown as Record<string, unknown>).evaluate = async () => ++polls > holdsAfter
    return e
  }

  it('is cut at the idle limit without progress', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    const run = engine(1_000_000).waitFor({ visible: 'composer.input' }, 1000)
    await assert.rejects(drive(run, 100, 20_000), (e: unknown) => e instanceof ProviderError && e.kind === 'timeout')
  })

  it('goes on while the page reports progress, and holds when the condition does', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    // The condition holds at the 60th poll (6 s): six times the idle limit, with the page loading all along.
    const run = engine(60).waitFor({ visible: 'composer.input' }, 1000, new Map(), { active: async () => true, backstopMs: 600_000 })
    await drive(run, 100, 20_000)
  })

  it('ends at the backstop though the page still reports progress', async () => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    const run = engine(1_000_000).waitFor({ visible: 'composer.input' }, 1000, new Map(), { active: async () => true, backstopMs: 3000 })
    await assert.rejects(drive(run, 100, 20_000), (e: unknown) => e instanceof ProviderError && e.kind === 'timeout')
  })

  it('ends at once when the page is closed, though the backstop is hours away', async () => {
    const closed = { ...fakePage, isClosed: () => true } as unknown as Page
    const e = new UiEngine(closed, shippedMap())
    await assert.rejects(
      e.waitFor({ visible: 'composer.input' }, 3_600_000, new Map(), { active: async () => true, backstopMs: 86_400_000 }),
      (err: unknown) => err instanceof ProviderError && err.kind === 'session_broken',
    )
  })
})
