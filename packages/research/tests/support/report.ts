/** The Topic `tables` after a judged round, and an answer that its report can be made of. */
import { existsSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { shownFlow } from '../../src/rounds.ts'
import { DIRECTION, OUTLINE, site, START } from './site.ts'

export const TIDES = 'https://www.harbour.example/tides'
export const DIARY = 'https://diary.example/two'
export const work = (n: number) => `w-${String(n).padStart(16, '0')}`
const CLAIMS = {
  C1: {
    point: 'P1',
    says: 'The office prints one table a year.',
    quote: 'A new table appears each January.',
    source: TIDES,
    day: '2026-12-30',
    support: 'full',
  },
  C2: {
    point: 'P1',
    says: 'Một nhật ký có 2 bảng.',
    told: 'A diary of one keeper counts 2 tables.',
    quote: 'q'.repeat(450),
    source: DIARY,
    day: '2026-12-31',
    support: 'partly',
  },
}
export const TOPIC = {
  ...OUTLINE,
  points: [
    { ...OUTLINE.points[0], level: 'moderate', why_level: ['chỉ một nơi nói'], missing: 'phía nam' },
    { ...OUTLINE.points[1], level: 'high', why_level: [] },
    OUTLINE.points[2],
  ],
  amendments: [{ at: '2026-12-30', what: 'add P3: Who prints it?', why: 'Chưa ai hỏi.' }],
}
const AIMS = { ...DIRECTION, known: ['A clock hangs in the hall.'], skip: ['Storms'], feedback: [{ at: '2026-12-30', text: 'Shorter, please.' }] }
export const round = (n: number, more: object = {}) => ({
  n,
  began: `2026-12-${28 + n}T04:00:00Z`,
  answered: START,
  ended: START,
  review: work(90 + n),
  dropped: [{ id: 'C9' }],
  measure: ['How long does a print last?'],
  questions: [
    {
      point: 'P1',
      title: `Which <table> is\n[it] ${n}?`,
      goal: 'x',
      work: work(n),
      at: START,
      status: 'succeeded',
      pages: [TIDES, DIARY],
      workers: ['reader/1', 'reader/2'],
    },
    { point: null, title: 'By hand', goal: 'x', work: work(n + 10), at: START, status: 'failed', by: 'hand' },
  ],
  ...more,
})
/** The Topic after a judged round, with nothing out. */
export function judged(state: object = {}, outline: object = TOPIC) {
  const s = site()
  s.approve()
  s.put('research/directions/tides.yml', AIMS)
  s.put('research/topics/tables.yml', outline)
  const begin = (more: object) =>
    s.begin({ rounds: [round(1)], claims: CLAIMS, sources: { [TIDES]: 'counts', [DIARY]: 'weak' }, reported: null, later: 'kept', ...more })
  begin(state)
  const list = (file: string): Record<string, unknown>[] => (existsSync(s.file(file)) ? parse(readFileSync(s.file(file), 'utf8')) : [])
  return {
    ...s,
    begin,
    page: () => parse(readFileSync(s.file('learning/tables.yml'), 'utf8')),
    offered: () => list('research/outcomes.yml'),
    held: () => list('research/held.yml'),
    flow: () => shownFlow(s.home, 'garden', 'tables', undefined)!,
  }
}

export const NOTE = `> [!summary] Kết luận
> Văn phòng in mỗi năm một bảng.[^1] Bằng chứng ở mức vừa, và chưa rõ ai in bảng của phía nam.

## Câu hỏi và phạm vi

Cần biết in bảng nào.

## Các phát hiện

### 1. Mỗi năm có một bảng

Văn phòng in một bảng vào tháng một.[^1] Một nhật ký kể hai bảng.[^2]

**Độ mạnh của bằng chứng: vừa.** Chỉ một nơi nói.

## Giới hạn

Chưa rõ ai in bảng.

[^1]: [Bảng thủy triều](${TIDES}), mở 2026-12-30
[^2]: [Nhật ký](${DIARY}), mở 2026-12-31
`
export const INSIGHT = {
  learned: 'Mỗi năm có 1 bảng.',
  on: 'lịch in của một cảng',
  why: 'Chỉ cần đặt một lần.',
  do: '',
  source: TIDES,
  since: '2026-12-30',
}
export const OUTCOME = {
  kind: 'development',
  what: 'Đặt bảng một lần mỗi năm.',
  why: 'Văn phòng in một bảng.',
  points: ['P1'],
  measure: 'Số lần đặt.',
}
export const REST = { insights: [INSIGHT], questions: [], outcomes: [OUTCOME] }
export const answer = (note = NOTE, rest: unknown = REST) =>
  `Decision: cannot tell\nEvidence: none\n\n\`\`\`\`markdown\n${note}\`\`\`\`\n\n\`\`\`json\n${JSON.stringify(rest)}\n\`\`\`\n`
