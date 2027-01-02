/** A Project of files in a home of its own, with a clock and Works that the test holds, for the rules of a round. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { temporaryHome } from '../../../host/tests/support/process.ts'
import type { Answer } from '../../src/answers.ts'
import type { Row } from '../../src/results.ts'
import { turn, type Host, type JudgeOrder, type Order, type State } from '../../src/rounds.ts'

const HOUR = 3_600_000
export const START = '2026-12-31T04:49:00Z'
export const NAMES = { machine: ['tidebox'], user: ['keeper'], home: '/srv/keeper', accounts: ['reader/7'] }
export const OUTLINE = {
  title: 'Tide tables',
  direction: 'tides',
  state: 'active',
  serves: 'In bảng nào.',
  serves_en: 'Which  table\nto print.',
  since: '2026-12-30T00:00:00Z',
  accept: ['a page of the office', 'a printed almanac'],
  points: [
    { id: 'P1', ask: 'Which tables are there?', state: 'partly', answer: 'One a year.' },
    { id: 'P2', ask: 'Bảng có đúng không?', ask_en: 'Is a table right?', state: 'answered', answer: 'Within ten minutes.' },
    { id: 'P3', ask: 'Who prints it?', state: 'open' },
  ],
}
/** Its first outlines were written, so that no look asks for them. */
export const DIRECTION = { title: 'Tides', goal: 'Know the tides.', state: 'approved', reject: ['a forum'], outlined: '2026-12-30T00:00:00Z' }
export const waits = (n: number, more: object = {}) => ({
  point: 'P1',
  title: `Table ${n}?`,
  goal: `Open page ${n}.`,
  decides: 'Which table the reader uses.',
  evidence: 'The page.',
  from: `N${n}`,
  ...more,
})
/** A report that no round makes old, so that a test of the rounds has none beside them. */
export const REPORTED = { day: START.slice(0, 10), rounds: 99, done: true }
export const EMPTY = { rounds: [], claims: {}, closed: [], waiting: [], tries: {}, reported: REPORTED }

/** The Project `garden`, given to the Host, with the Topic `tables`. */
export function site() {
  const home = temporaryHome('system-rounds-')
  const file = (path: string) => join(home, 'projects/garden', path)
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(file(path)), { recursive: true })
    writeFileSync(file(path), typeof value === 'string' ? value : path.endsWith('.json') ? JSON.stringify(value) : stringify(value))
  }
  put('research/flow.yml', { by: 'host' })
  put('research/directions/tides.yml', DIRECTION)
  put('research/topics/tables.yml', OUTLINE)
  let now = Date.parse(START)
  const rows: (Row & { result?: string; started?: string | null; task: { title: string; goal: string; context?: string } })[] = []
  const orders: Order[] = []
  /** What the Artifacts say, and by Work the answers of its website Workers. */
  const texts = new Map<string, string>()
  const reports = new Map<string, Answer['reports']>()
  /** The judgements that were asked for, each with its Work. */
  const judged: (JudgeOrder & { work: string; status: string; result?: string; started?: null })[] = []
  const marks: Parameters<Host['mark']>[0][] = []
  /** The work list of the Project, and when each item of it was done. */
  const list: Parameters<Host['list']>[0][] = []
  const finished: Record<string, string> = {}
  /** The items that somebody began. */
  const begun = new Set<string>()
  const noted = (item: (typeof list)[number], note: string) => {
    if (!item.note.endsWith(note)) item.note += `\n${note}`
  }
  const place: Awaited<ReturnType<Host['place']>>[] = [{ missing: 'no place' }]
  const id = () => `w-${String(rows.length + 1).padStart(16, '0')}`
  /** A Work that somebody else asked. */
  const other = (key: string, admittedAt: string, status: string, title: string, context = '') => {
    const scheduled = key.startsWith('schedule/')
    const row = {
      work: id(),
      key,
      topic: scheduled ? key.split('/')[1]! : 'tables',
      scheduled,
      status,
      admittedAt,
      started: admittedAt,
    }
    rows.push({ ...row, task: { title, goal: `Goal of ${title}`, context } })
    return row.work
  }
  const host: Host = {
    now: () => now,
    names: NAMES,
    holdAt: 3,
    results: async (project) => (project === 'garden' ? structuredClone(rows).sort((a, b) => (a.admittedAt < b.admittedAt ? 1 : -1)) : []),
    async work(work) {
      const row = [...rows, ...judged].find((one) => one.work === work)
      return row && { status: row.status, started: row.started ?? null, ...(row.result === undefined ? {} : { result: row.result }) }
    },
    task: async (work) => rows.find((one) => one.work === work)?.task,
    async submit(order) {
      const there = rows.find(({ key }) => key === order.key)
      if (there) return { work: there.work }
      orders.push(structuredClone(order))
      const admittedAt = new Date(now).toISOString()
      const { title, goal } = order.task as { title: string; goal: string }
      rows.push({ work: id(), key: order.key, topic: order.topic, scheduled: false, status: 'running', admittedAt, started: admittedAt, task: { title, goal } })
      return { work: rows.at(-1)!.work }
    },
    place: async () => place[0]!,
    async judge(order) {
      const there = judged.find(({ key }) => key === order.key)
      if (!there) judged.push({ ...structuredClone(order), work: `w-${String(judged.length + 1).padStart(16, 'a')}`, status: 'running' })
      return { work: (there ?? judged.at(-1)!).work }
    },
    text: async (artifact) => texts.get(artifact),
    reports: async (work) => reports.get(work) ?? [],
    async mark(order) {
      marks.push(order)
      return {}
    },
    async list(item) {
      const there = list.find(({ id }) => id === item.id)
      if (there) noted(there, item.note)
      else list.push({ ...item })
      return {}
    },
    async takeBack({ id, note }) {
      const there = list.find((one) => one.id === id)
      if (there && begun.has(id)) {
        noted(there, note)
        return { stays: true }
      }
      if (there) list.splice(list.indexOf(there), 1)
      return { stays: false }
    },
    finished: async ({ items }) => ({
      done: Object.fromEntries(items.flatMap((id) => (finished[id] === undefined ? [] : [[id, finished[id]]]))),
      gone: items.filter((id) => finished[id] === undefined && !list.some((one) => one.id === id)),
    }),
  }
  const path = file('research/state/tables.json')
  return {
    home,
    file,
    put,
    rows,
    orders,
    texts,
    reports,
    judged,
    marks,
    list,
    finished,
    begun,
    host,
    /** Names the repository where the rounds are judged. */
    approve: () => (place[0] = { repository: '/srv/empty', commit: 'c'.repeat(40) }),
    /** Ends the judgement that runs with this answer, or without one. */
    answer(text: string | object | undefined) {
      const one = judged.at(-1)!
      if (text === undefined) return Object.assign(one, { status: 'failed' })
      const id = `sha256:${one.work}`
      texts.set(id, typeof text === 'string' ? text : `Decision: cannot tell\n\n\`\`\`json\n${JSON.stringify(text)}\n\`\`\`\n`)
      return Object.assign(one, { status: 'succeeded', result: id })
    },
    other,
    path,
    state: () => JSON.parse(readFileSync(path, 'utf8')) as State,
    begin: (state: object) => put('research/state/tables.json', { ...EMPTY, ...state }),
    events: () =>
      existsSync(file('research/events.jsonl'))
        ? readFileSync(file('research/events.jsonl'), 'utf8')
            .trim()
            .split('\n')
            .map((one) => JSON.parse(one))
        : [],
    look: async (topic = 'tables') => (await turn(home, host)).get(`garden/${topic}`),
    at: (hours: number) => (now = Date.parse(START) + hours * HOUR),
    end: (status = 'succeeded') => {
      for (const row of rows) if (row.status === 'running') Object.assign(row, { status, result: `sha256:${row.work}` })
    },
  }
}
