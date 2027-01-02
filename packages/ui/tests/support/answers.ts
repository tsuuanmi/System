/** Made-up answers of a Host, each checked against its schema of `@system/api`, so no test rests on a shape a Host cannot give. */
import { operations, type OperationName, type Result } from '@system/api'

export const RUNNING = 'w-0000000000000001'
export const SECOND = 'w-0000000000000002'
export const FAILED = 'w-0000000000000004'
export const AT = '2026-01-15T09:00:00.000Z'
const SHA = 'a'.repeat(40)

const fit = <N extends OperationName>(name: N, value: unknown): Result<N> => operations[name].result.parse(value) as Result<N>

/** An open question as `status` gives it, asked two hours before the answer. */
export const questionOf = (question: string, more: object = {}) => ({
  project: 'shop',
  item: 'csv',
  title: 'The export command writes CSV',
  question,
  recommend: 'Yes.',
  askedAt: '2026-01-15T07:00:00.000Z',
  ...more,
})

export const status = (change: (answer: any) => void = () => {}): Result<'status'> => {
  const answer = {
    at: AT,
    host: {
      ready: true,
      release: SHA,
      slots: 2,
      unconfirmed: { items: [], omitted: 0 },
      notMounted: { items: [], omitted: 0 },
      sandbox: { 'claude-code': 'on' },
      settings: { pendingRestart: { items: [], omitted: 0 } },
    },
    running: {
      items: [{ id: RUNNING, title: 'The export command writes CSV', workflow: 'development', project: 'shop', admittedAt: '2026-01-15T08:41:00.000Z' }],
      omitted: 0,
    },
    ended: {
      since: '2026-01-14T09:00:00.000Z',
      submitted: { succeeded: 3, failed: 1, notPublished: 0 },
      schedules: { succeeded: 34, failed: 1, notPublished: 1 },
      failures: { items: [{ class: 'check-failed', reason: 'the Check failed on <commit>', count: 2, works: { items: [FAILED], omitted: 1 } }], omitted: 0 },
      latest: {
        items: [
          {
            id: FAILED,
            title: 'The import skips empty lines',
            workflow: 'development',
            project: 'shop',
            status: 'failed',
            endedAt: '2026-01-15T06:00:00.000Z',
          },
          { id: 'w-0000000000000006', workflow: 'development', status: 'succeeded', endedAt: '2026-01-15T05:00:00.000Z' },
        ],
        omitted: 0,
      },
    },
    accounts: { items: [{ account: 'gemini-website/2', state: 'signed-out', signedOutSince: '2026-01-15T03:00:00.000Z', used: {} }], omitted: 0 },
    schedules: { total: 2, troubled: { items: [], omitted: 0 } },
    pullRequests: {
      items: [
        {
          repository: 'example/shop',
          open: {
            items: [{ number: 41, title: 'A receipt shows the tax', url: 'https://example.com/shop/pull/41', draft: false, checks: 'passed' }],
            omitted: 0,
          },
        },
      ],
      omitted: 0,
    },
    operator: {
      signedOut: { items: [{ account: 'gemini-website/2', since: '2026-01-15T03:00:00.000Z' }], omitted: 0 },
      asked: {
        items: [questionOf('Keep the old import command?', { askedAt: '2026-01-15T08:40:00.000Z' })],
        omitted: 0,
      },
    },
    todo: {
      items: [
        {
          project: 'shop',
          list: {
            items: [{ id: 'csv', title: 'The export command writes CSV', when: 'now', state: 'in progress', because: `${RUNNING} runs` }],
            omitted: 4,
            omittedNotDone: 4,
            doneEarlier: 0,
          },
        },
      ],
      omitted: 0,
      unlisted: { works: { items: [], omitted: 0 }, pullRequests: { items: [], omitted: 0 } },
    },
  }
  change(answer)
  return fit('status', answer)
}

export const hostStatus = (): Result<'host.status'> =>
  fit('host.status', {
    ready: true,
    root: '/made/up',
    pid: 1,
    rows: [],
    slots: 2,
    unconfirmed: [],
    works: { total: 3, running: 1 },
    schedules: [
      {
        name: 'shop-formats',
        nextAt: '2026-01-15T12:00:00.000Z',
        last: { work: SECOND, status: 'running', retry: false },
        held: { topics: [{ topic: 'tides', why: 'x' }] },
      },
      {
        name: 'library-search',
        reason: 'calendar',
        last: { work: 'w-9999999999999999', status: 'failed', retry: true },
        trouble: [{ kind: 'failing', since: AT, message: '2 questions in a row ended without an answer' }],
      },
    ],
  })

export const workerList = (): Result<'worker.list'> =>
  fit('worker.list', {
    workers: [
      {
        ref: 'claude-code/1',
        runtime: 'claude-code',
        capabilities: [],
        state: 'headroom',
        quota: { observedAt: AT, windows: { five_hour: { percentUsed: 35, resetsAt: '2026-01-15T11:00:00.000Z' } } },
      },
      { ref: 'codex/1', runtime: 'codex', capabilities: [], state: 'over', until: '2026-01-16T02:00:00.000Z' },
      { ref: 'gemini-website/2', runtime: 'gemini-website', capabilities: [], state: 'signed-out' },
      { ref: 'citations/note', runtime: 'citations', capabilities: [], state: 'headroom' },
      { ref: 'operations/measure', runtime: 'operations', capabilities: [], state: 'headroom' },
    ],
  })

export const researchList = (): Result<'research.list'> =>
  fit('research.list', {
    results: [
      {
        work: 'w-0000000000000005',
        status: 'succeeded',
        title: 'How do shops round tax?',
        project: 'shop',
        admittedAt: '2026-01-15T05:00:00.000Z',
        answeredBy: ['muse-website/1'],
        conclusion: 'Once, on the total.',
        evidence: 'found',
        citations: { found: 1, total: 1 },
      },
    ],
  })

export const workList = (): Result<'work.list'> =>
  fit('work.list', {
    works: [
      { id: SECOND, status: 'running', title: 'Which CSV dialects do spreadsheets read?', project: 'shop', admittedAt: AT },
      { id: FAILED, status: 'failed', title: 'The import skips empty lines', project: 'shop', admittedAt: AT, reason: 'the Check "check" failed on 1a2b3c4' },
    ],
  })

/** A running Work whose steps and Attempts are `steps`: `[id, state, [Attempt status, Worker][]]`. */
export const workShow = (id: string, steps: [string, string, [string, string][]][]): Result<'work.show'> =>
  fit('work.show', {
    id,
    status: 'running',
    workflow: { id: 'development', version: 1 },
    task: 'artifact',
    integration: { state: 'pending' },
    acceptance: 'unverified',
    events: 3,
    admittedAt: AT,
    updatedAt: AT,
    steps: steps.map(([step, state, attempts]) => ({
      id: step,
      kind: /^check(-\d+)?$/.test(step) ? 'check' : 'worker',
      state,
      attempts: attempts.map(([status, worker], n) => ({ id: `${step}-${n}`, status, worker })),
    })),
  })
