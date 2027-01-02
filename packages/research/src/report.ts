/**
 * The report of a Topic: the Task that asks for it, from the claims that stand, and what its answer makes of the page, its insights and
 * the outcomes. The words of the Task and the rules are those of a program outside the Host, so that a Project can go from one to the
 * other. Nothing here reads or writes a file, and no reason repeats a word of the answer.
 */
import { z } from 'zod'
import { isMap, Refused, refused } from './files.ts'
import { blockOf, DATA, LEVELS, maskedBy, toldOf, type Mask, type Outline } from './judge.ts'
import { isAddress, mapsOf, needed, type Insight } from './learning.ts'
import { dumped, first, flat, line, said, severalOf, type Asked } from './question.ts'

type Fields = Record<string, unknown>

/** A note holds fewer characters than this. */
const MOST_NOTE = 30_000
/** What the note may have come to once the questions stand in it, and what these have however long the text and the changes of the outline are. */
const FILLED = 19_900
const LEAST_ASKED = 3000
/** Of a report without its footnotes and the parts that this program adds. Far over the 2,000 asked for: a refusal costs a whole new turn. */
const MOST_WORDS = 3200
const MOST_INSIGHTS = 3
/** An insight is one sentence a field, and shorter than this. */
const SENTENCE = 400
/** How many outcomes of an answer are looked at, and how long a text of one may be: the file of all of them has a limit. */
const OUTCOMES = 4
const OUTCOME = 1000
const QUOTED = 400
const KINDS = ['development', 'operations', 'insight']
const NAMES: Record<string, string> = { high: 'cao', moderate: 'vừa', low: 'thấp', 'very low': 'rất thấp' }
const WEAK = ' (a blog, news or own figures: name it as such, and rest no conclusion on it alone)'
const NUMBER = /\p{Nd}/u
const FINDINGS = '\n## Các phát hiện'
export const WAY =
  'Answer with the two lines your instructions ask for first, then exactly the fenced blocks asked for and nothing else (no Findings section). Read no file of the repository and run no command: everything is in the context.'

const goalOf = (
  title: string,
) => `Write the scientific report of the Topic "${title}" in Vietnamese, from the claims in the context. A person reads it from top to bottom as their main way to learn what the research found, and may use it for a study or a decision. It is a review that weighs the evidence, not a log. ${WAY} Exactly two fenced blocks.
1. A block fenced with four backticks and the word markdown, the report:
- Its first lines are the callout "> [!summary] Kết luận" with two to four sentences: the answer, how sure it is, and what to do or decide now. Say plainly what is not known. Every line of it begins with ">".
- "## Câu hỏi và phạm vi": one or two short paragraphs: why this is asked, which decision it serves, what the report does not answer.
- "## Các phát hiện": one numbered heading of level 3 for each point of the outline that has an answer, "### 1. ...", in the order that serves the decision. Each heading is a claim, not a subject. Under each, one to three short paragraphs that compare what the sources say, with numbers, samples, dates and limits, and last a line "**Độ mạnh của bằng chứng: <cao|vừa|thấp|rất thấp>.** <why, in one sentence>", with the level given in the context. At most one table under a heading, of at most 3 columns.
- "## Chỗ các nguồn mâu thuẫn": each with both sides, and which is better supported and why. Leave the section out when there is none.
- "## Giới hạn": what was not found, what could not be opened, and what the evidence was measured on when that is not what the reader does. A point that is not answered is named here.
- "## Có gì mới": one bullet a day with new results, newest first, "- **31/12:** ...", at most 4, each one sentence.
- Last, the footnotes "[^1]: [Tên trang ngắn](address), mở YYYY-MM-DD". One footnote a page, numbered in the order of the text, at most 40. Copy each address letter for letter.
Each fact has a footnote right after it, also in a table. Tell a claim as narrowly as it stands, and a number with what it was measured on; where only the line "The reader of the page had said" names that, say that it comes from the reader and not from the quoted text. A conclusion of your own is written as one ("Vì vậy", "Có thể hiểu là") and rests on facts with footnotes. Where a present report is given, keep what still holds with its wording, and put new results where they belong.
About 900 to 2,000 words without the footnotes, fewer when the claims hold less. Do not count them: a program does. Short sentences, plain words, a hard term explained once, no English quotation, no claim or Work number, no word about Workers. Say nothing of how the research was made: a program adds that section and the appendix. No heading of level 1, no code, no HTML, no image, no link outside the footnotes, no double square brackets.
2. A block fenced with json: {"insights":[{"learned":"","on":"","why":"","do":"","source":"<address>","since":"YYYY-MM-DD"}],"questions":[],"outcomes":[{"kind":"development|insight|operations","what":"","why":"","points":["P1"],"measure":""}]}
- insights: at most 3, the few things most worth knowing now, in Vietnamese, one short sentence a field: what was learned, why it matters to the reader, and the one next step, or null. "learned" claims no more than the source showed: a result of one kind of thing is told of that kind and not of all ("test do mô hình tự viết", not "test"). "on": what it was measured on, in a few Vietnamese words: the sample, and who or what made the thing measured; "" only when "learned" holds no figure and no result of a study.
- outcomes: at most 2 new ones, in Vietnamese, only what the evidence carries, the most useful first; a person answers each one, so an empty list is a good answer. "development": a change of code, a pipeline or a way of working, or an own trial for a question no page can answer; "measure" says what is counted before and after, and at what value the change is kept. "insight": something that changes how a decision is seen; "measure" is "". "operations": a change of a schedule, a limit, a guide or what is watched; "measure" says which figure should move. "what": one sentence that a person can say yes or no to. "why": one sentence with the fact it rests on. "points": the points of the outline it rests on. To look further on the web, to follow a page or to confirm a fact on one is never an outcome: the next round does that by itself. Never repeat an outcome told before, also one that was dropped.`

/** A round that was judged, as far as a report tells of it. */
export interface Told {
  n: number
  began: string
  questions: Asked[]
  dropped?: unknown[]
  measure?: unknown
}
export interface Given {
  outline: Outline
  direction: Fields
  /** Only those that were judged. */
  rounds: readonly Told[]
  claims: Record<string, Fields>
  sources: Record<string, string>
  today: string
}

/**
 * By address of a claim, what a Task has in its place where a part of it is private: two that would then be the same are told apart by a
 * number at the end, so that the answer says which one it cites.
 */
function hiddenOf(claims: Given['claims'], mask: Mask): Map<string, string> {
  const hidden = new Map<string, string>()
  const used = new Map<string, number>()
  for (const source of new Set(Object.values(claims).map((one) => said(one.source)))) {
    const told = mask(source)
    if (told === source) continue
    const nth = (used.get(told) ?? 0) + 1
    used.set(told, nth)
    hidden.set(source, nth === 1 ? told : `${told}#${nth}`)
  }
  return hidden
}

/** The Task of a report. `told` are the outcomes of the whole Project, and `present` is the note that stands now. */
export function reportTask(
  { outline, direction, rounds, claims, sources, today }: Given,
  told: readonly unknown[],
  present: string,
  mask: Mask,
): Record<string, unknown> {
  const masked = maskedBy(mask)
  const hidden = hiddenOf(claims, mask)
  const title = mask(needed(outline.title, 'title of the outline'))
  const levels = outline.points.map((point) => {
    const why = Array.isArray(point.why_level) ? point.why_level.map(said) : []
    const { [said(point.level)]: name = 'chưa có' } = NAMES
    return masked`${point.id}: ${name} (${why.join(', ') || 'không thấy lý do để hạ'}); missing: ${said(point.missing) || 'nothing'}`
  })
  const stand = Object.entries(claims).map(([key, one]) => {
    const source = said(one.source)
    // Where a claim was made narrower and holds a figure, what the reader of the page had said may name what the figure was measured on.
    const wider = one.told && NUMBER.test(said(one.says)) ? masked`\n   The reader of the page had said: ${said(one.told)}` : ''
    const weak = Object.hasOwn(sources, source) && sources[source] === 'weak' ? WEAK : ''
    const says = masked`${key} (${said(one.point)}, opened ${said(one.day)}): ${said(one.says)}`
    return `${says}\n   > ${first(mask(said(one.quote)), QUOTED)}\n   Source: ${hidden.get(source) ?? source}${weak}${wider}`
  })
  /** As it is written, with what is private taken out of each text in it, also where that is a number by itself. */
  const open = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(open)
    if (isMap(value)) return Object.fromEntries(Object.entries(value).map(([key, one]) => [mask(key), open(one)]))
    const text = typeof value === 'number' ? String(value) : value
    return typeof text !== 'string' || mask(text) === text ? (value ?? null) : mask(text)
  }
  const before = told.filter(isMap).map((one) => Object.fromEntries(['id', 'topic', 'kind', 'what', 'state'].map((key) => [key, open(one[key])])))
  const trials = rounds.flatMap(({ measure }) => (Array.isArray(measure) ? measure.map(open) : []))
  return {
    title: first(`Báo cáo của Topic: ${title}`, 180),
    goal: goalOf(title),
    decides: 'What the report of this Topic says today.',
    evidence: 'The claims in the context.',
    context: `${DATA}

Today is ${today}.

${toldOf(outline, direction, mask)}

LEVEL OF EACH POINT, reckoned by a program; use these words:
${levels.join('\n')}

CLAIMS that stand, the only evidence:
${stand.join('\n')}

OUTCOMES told before by this Topic and the others of the Project, with what the operator answered; one that says the same is a repetition: ${dumped(before)}

WHAT ONLY AN OWN TRIAL CAN ANSWER, from the Workers: ${dumped(trials)}

PRESENT REPORT:
${mask(present) || 'none'}`,
    constraints: [
      'Use only the text given here, nothing from memory. Leave out a fact that no claim holds.',
      'Never fill a gap with a guess: a missing point is said to be missing.',
    ],
  }
}

/** What an answer is checked against and what this program adds to it, as it stood when the report was asked for: another round may come before the answer. */
export interface Basis {
  /** Whether the Topic was done by then. */
  done: boolean
  method: string
  asked: string[]
  changes: string[]
  /** The addresses of the claims that stand. */
  sources: string[]
  /** Those of them that the Task has in another form, each with that form. */
  hidden: [source: string, told: string][]
  /** By point, how far it is answered and its level. */
  points: Record<string, { state: string; level: string }>
  /** The Works that were asked, oldest first. */
  works: string[]
  /** How many claims stood. */
  claims: number
}

/** A text of the outline or of a Question as it may stand in a note: one line without what would make a link, code or HTML of it. */
const plainly = (text: string) =>
  line(text)
    .replace(/[[\]|<>`]/g, ' ')
    .replaceAll('://', ' ')
    .replace(/%%|~~~|\$=/g, ' ')

export function basisOf({ outline, direction, rounds, claims, today }: Given, mask: Mask): Basis {
  const asked = rounds.flatMap((round) => round.questions.map((one) => ({ n: round.n, one })))
  const sent = asked.flatMap(({ one }) => (one.work === undefined ? [] : [one]))
  const pages = new Set(sent.flatMap((one) => one.pages ?? []))
  const stand = Object.values(claims)
  const lost = rounds.reduce((sum, { dropped }) => sum + (Array.isArray(dropped) ? dropped.length : 0), 0)
  const narrow = stand.filter(({ support }) => support === 'partly').length
  const same = sent.filter(({ workers }) => workers?.length && new Set(workers.map((one) => one.split('/')[0])).size === 1).length
  const several = (key: string, otherwise: string) => first(plainly(severalOf(outline, direction, key, otherwise)), 1000)
  const began = rounds
    .map((round) => round.began)
    .sort()[0]
    ?.slice(0, 10)
  return {
    done: outline.state === 'done',
    method: `## Cách làm

Đây là tổng quan nhanh do máy làm, từ ${began} tới ${today}: ${rounds.length} vòng, ${sent.length} câu hỏi, mỗi câu do hai hoặc ba nguồn trả lời độc lập${same ? `, ${same} câu chỉ có câu trả lời của một nhà cung cấp` : ''}. Các câu trả lời dẫn ${pages.size} trang. ${stand.length} ý còn lại sau khi kiểm chữ trên trang và kiểm đoạn trích có ủng hộ ý đó không; ${lost} ý bị bỏ ở bước thứ hai, ${narrow} ý được viết hẹp lại cho đúng với đoạn trích. Tính là nguồn: ${several('accept', 'trang chính thức, bài báo, chuẩn, kho mã chính thức')}. Không tính: ${several('reject', 'blog, tin tức, kết quả tìm kiếm')}.

So với một tổng quan hệ thống, các bước sau được rút ngắn: tìm bằng công cụ tìm kiếm web chứ không tìm hết một cơ sở dữ liệu, một mô hình kiểm ý thay cho hai người, không đăng ký đề cương ở nơi công khai. Độ mạnh của bằng chứng là mức chấm nhanh dựa trên GRADE: máy xét từng tiêu chí, chương trình tính ra mức. Trước khi dùng trong một bài công bố, cần người đọc lại các nguồn chính.`,
    asked: asked.map(({ n, one }) => `- Vòng ${n}, ${one.point ? plainly(one.point) : 'hỏi tay'}: ${plainly(one.title)}`),
    changes: mapsOf(outline.amendments, 'amendments', ({ at, what, why }) => `- ${plainly(said(at))}: ${plainly(said(what))}. Lý do: ${plainly(said(why))}`),
    sources: [...new Set(stand.map(({ source }) => said(source)).filter(isAddress))],
    // The longest first, for one can be the beginning of another.
    hidden: [...hiddenOf(claims, mask)].filter(([source]) => isAddress(source)).sort(([, a], [, b]) => b.length - a.length),
    points: Object.fromEntries(outline.points.map(({ id, state, level }) => [id, { state: state ?? 'open', level: said(level) }])),
    works: sent.map(({ work }) => work!),
    claims: stand.length,
  }
}

const sizeOf = (lines: readonly string[]) => lines.reduce((sum, one) => sum + one.length + 1, 0)
/** The lines where they have room, else the newest of them below the line that says how many are gone. */
function fitting(lines: string[], room: number, goneOf: (count: number) => string): string[] {
  if (sizeOf(lines) <= room) return lines
  let left = room - goneOf(lines.length).length - 1
  let from = lines.length
  while (from > 0 && lines[from - 1]!.length + 1 <= left) left -= lines[--from]!.length + 1
  return [goneOf(from), ...lines.slice(from)]
}
/** The Questions that were asked and the changes of the outline, in at most `room` characters where one line of each has room: the oldest Questions go first, down to `LEAST_ASKED`. */
function appendixOf({ asked, changes }: Basis, room: number): string {
  const [head, changed] = ['## Phụ lục: câu đã hỏi\n\n', '\n\n## Phụ lục: thay đổi của đề cương\n\n']
  const rest = changes.length ? changed.length + sizeOf(changes) : 0
  const questions =
    head + fitting(asked, Math.max(LEAST_ASKED, room - rest) - head.length, (count) => `- ${count} câu cũ hơn nằm trong hồ sơ của Topic.`).join('\n')
  if (!changes.length) return questions
  const left = room - questions.length - changed.length
  return questions + changed + fitting(changes, left, (count) => `- ${count} thay đổi cũ hơn nằm trong đề cương.`).join('\n')
}

/** The one block of the answer that is fenced as a note. Line by line, as `blockOf` does it. */
function noteIn(answer: string): string {
  const found: string[] = []
  let open: string[] | undefined
  for (const one of answer.split('\n')) {
    if (open === undefined) {
      if (one.trimEnd() === '````markdown') open = []
    } else if (one.trimEnd() === '````') {
      found.push(open.map((each) => `${each}\n`).join(''))
      open = undefined
    } else open.push(one)
  }
  if (found.length !== 1) throw refused('kết quả không có đúng một ghi chú')
  return found[0]!
}

const FORBIDDEN: [what: string, form: RegExp][] = [
  ['chú thích ẩn', /%%/],
  ['nhúng', /!\[/],
  ['liên kết trong vault', /\[\[/],
  ['mã', /```|~~~|<%|`=|\$=/],
  ['HTML', /<[a-zA-Z/!]/],
  ['thuộc tính', /^---[^\S\n]*$/m],
]
/** What can stand right after an address and be no part of it: a mark of a sentence or of Markdown, or a footnote. */
const AFTER = /(?:[.,;:!?…*_~`|"'”’\]]|\[\^\d+\])$/
/** The most of these that are taken off one address. */
const MOST_AFTER = 10
/**
 * The address that begins at a place of a note, as a reader is given it, and where it ends: at white space, at a `)` that no `(` in it
 * opened, or at the next `](`. A backslash before a mark is no part of it.
 */
function addressAt(note: string, start: number): { address: string; end: number } {
  let address = ''
  let open = 0
  let end = start
  for (; end < note.length && !/\s/.test(note[end]!) && !note.startsWith('](', end); end++) {
    if (note[end] === '(') open++
    else if (note[end] === ')' && open-- === 0) break
    else if (note[end] === '\\' && /[!-/:-@[-`{-~]/.test(note[end + 1] ?? '') && !note.startsWith('](', end + 1)) end++
    address += note[end]
  }
  return { address, end }
}
/**
 * The addresses of a note: what stands where a link has it, and each word with `://`. A word is given in the ways it can be
 * meant: as it stands, and without one more of the marks after it, for an address can end in one.
 */
function addressesIn(note: string): string[][] {
  const found = [...note.matchAll(/\]\(\s*/g)].map(({ 0: begin, index }) => [addressAt(note, index + begin.length).address])
  let last = 0
  for (const { index } of note.matchAll(/:\/\//g)) {
    // One in an address, such as after its `?`, is a part of that.
    if (index < last) continue
    const { address, end } = addressAt(note, index)
    const ways = [(/[a-z][a-z0-9+.-]*$/i.exec(note.slice(Math.max(0, index - 20), index))?.[0] ?? '') + address]
    while (ways.length <= MOST_AFTER && AFTER.test(ways.at(-1)!)) ways.push(ways.at(-1)!.replace(AFTER, ''))
    found.push(ways)
    last = end
  }
  return found
}
/** Whether an address is one of these, or the page above or below it: whole parts of the path of the same host, and there alone of what follows a `?`. */
type Cited = (address: string) => boolean
function citedIn(sources: readonly string[]): Cited {
  const partsOf = (address: string) => {
    const url = URL.canParse(address) ? new URL(address) : undefined
    // A name before the host would make another host look like the one of a claim.
    if (!url || url.username || url.password) return undefined
    return { origin: url.origin, path: url.pathname.replace(/\/$/, '').split('/'), rest: url.search + url.hash }
  }
  type Parts = NonNullable<ReturnType<typeof partsOf>>
  const isAbove = (a: Parts, b: Parts) => {
    if (a.origin !== b.origin || a.path.length > b.path.length || a.path.some((part, n) => part !== b.path[n])) return false
    return a.rest === '' || (a.path.length === b.path.length && (b.rest === a.rest || ['#', '&'].some((mark) => b.rest.startsWith(a.rest + mark))))
  }
  const known = sources.flatMap((one) => partsOf(one) ?? [])
  return (address) => {
    if (sources.includes(address)) return true
    const parts = partsOf(address)
    return parts !== undefined && known.some((one) => isAbove(one, parts) || isAbove(parts, one))
  }
}

/** The note as it may stand on a page: prose, links to pages that a claim cites, and nothing that runs or embeds. */
function clean(written: string, sources: readonly string[], isCited: Cited): string {
  const note = written.trim()
  if (note.length >= MOST_NOTE) throw refused(`trang dài hơn ${MOST_NOTE} ký tự cùng phần cách làm và phụ lục`)
  if (!note.startsWith('> [!summary]') || note.length <= 200) throw refused('không đúng dạng ghi chú')
  for (const [what, form] of FORBIDDEN) if (form.test(note)) throw refused(`có phần không cho phép: ${what}`)
  // That of a claim can have a `)` in it, where the word ends.
  for (const [n, ways] of addressesIn(note).entries())
    if (!/^https?:\/\//.test(ways[0]!) || !(ways.some(isCited) || sources.some((one) => one.startsWith(`${ways[0]})`))))
      throw refused(`địa chỉ không có trong nguồn: địa chỉ thứ ${n + 1}`)
  const numbers = (form: RegExp) => new Set([...note.matchAll(form)].map(([, n]) => n!))
  const [used, given] = [numbers(/\[\^(\d+)\](?!:)/g), numbers(/^\[\^(\d+)\]:/gm)]
  const odd = [...new Set([...used, ...given])].filter((n) => !used.has(n) || !given.has(n))
  if (odd.length) {
    const named = odd.filter((n) => n.length < 4).sort((a, b) => Number(a) - Number(b))
    throw refused(`chú thích nguồn không khớp${named.length ? `: ${named.slice(0, 10).join(', ')}` : ''}`)
  }
  return note
}

const sentence = z
  .string()
  .max(SENTENCE - 1)
  .refine((value) => value.trim() !== '')
const answerSchema = z.object({
  insights: z
    .array(
      z.object({
        learned: sentence,
        on: z
          .string()
          .max(SENTENCE - 1)
          .nullish(),
        why: sentence,
        do: z.string().nullish(),
        source: z.string(),
        since: z.string(),
      }),
    )
    .max(MOST_INSIGHTS),
  questions: z.array(z.unknown()),
  outcomes: z.array(z.looseObject({})),
})
/** What came of a report, before it has an ID. */
export interface Proposed extends Fields {
  kind: string
  what: string
  why: string
  points: string[]
  measure: string
  level: string
}

/** The insights that say what a figure of theirs was measured on; one that does not is left out. */
function insightsOf(all: z.infer<typeof answerSchema>['insights'], isCited: Cited): Insight[] {
  return all.flatMap(({ learned, on: measured, why, do: next, source: address, since }, n) => {
    const source = address.replace(/^http:\/\//, 'https://')
    if (!isAddress(source) || !isCited(source)) throw refused(`nguồn của insight ${n + 1} không có trong nguồn`)
    const on = line(measured ?? '').replace(/(?<!\.)\.+$/, '')
    // A figure without what it was measured on reads as if it held everywhere.
    if (NUMBER.test(learned) && [...on].length < 5) return []
    const told = on && !flat(learned).includes(flat(on)) ? `${line(learned).replace(/(?<!\.)\.+$/, '')} (đo trên ${on}).` : learned
    return [{ learned: told, why, do: next?.trim() ? next : null, source, since }]
  })
}

function outcomesOf(all: readonly Fields[], points: Basis['points']): Proposed[] {
  return all.slice(0, OUTCOMES).flatMap((one) => {
    const [kind, what, why, measure] = ['kind', 'what', 'why', 'measure'].map((key) => line(said(one[key]))) as [string, string, string, string]
    const named = Array.isArray(one.points) ? one.points.map(said) : []
    if (!KINDS.includes(kind) || [...what].length < 10 || !why || !named.length || !named.every((id) => Object.hasOwn(points, id)))
      throw refused('một kết quả thiếu loại, lý do hoặc điều của đề cương')
    if (Math.max(what.length, why.length, measure.length) > OUTCOME) throw refused(`một kết quả có phần dài hơn ${OUTCOME} ký tự`)
    // Nothing is known there yet: that is a next Question, and no outcome.
    if (kind !== 'development' && named.every((id) => points[id]!.state === 'open')) return []
    if (kind === 'development' && !measure) throw refused('một kết quả Development không nói đo gì trước và sau')
    // An answer can name one point very many times, and an outline has few.
    const unique = [...new Set(named)]
    const level = LEVELS[Math.max(0, Math.min(...unique.map((id) => LEVELS.indexOf(points[id]!.level))))]!
    return [{ kind, what, why, points: unique, measure, level }]
  })
}

/** What the answer makes of the page: the note with the parts of this program, the insights, and the outcomes that it proposes. Or a throw of the rule it breaks. */
export function reportOf(answer: string, basis: Basis): { note: string; insights: Insight[]; outcomes: Proposed[] } {
  const got = blockOf(answer, answerSchema)
  const written = noteIn(answer)
  const footnote = /^\[\^\d+\]:/m
  if (!written.includes(FINDINGS) || !/^\[\^1\]:/m.test(written)) throw refused('báo cáo thiếu phần "Các phát hiện" hoặc thiếu nguồn')
  const words = written.slice(0, footnote.exec(written)!.index).split(/\s+/).filter(Boolean).length
  if (words > MOST_WORDS) throw refused(`báo cáo dài ${words} từ, nhiều nhất ${MOST_WORDS}`)
  // One that is far too long already would only get much longer with the whole addresses.
  const shown = (text: string) => (text.length > 2 * MOST_NOTE ? text : basis.hidden.reduce((all, [source, told]) => all.replaceAll(told, () => source), text))
  const body = shown(written)
  const isCited = citedIn(basis.sources)
  // The parts of this program go in before the note is checked as a whole.
  const told = body.replace(FINDINGS, () => `\n${basis.method}\n${FINDINGS}`)
  const at = footnote.exec(told)!.index
  const note = clean(`${told.slice(0, at)}${appendixOf(basis, Math.max(LEAST_ASKED, FILLED - told.length))}\n\n${told.slice(at)}`, basis.sources, isCited)
  return {
    note,
    insights: insightsOf(
      got.insights.map((one) => ({ ...one, source: shown(one.source) })),
      isCited,
    ),
    outcomes: outcomesOf(got.outcomes, basis.points),
  }
}

/** Runs `check`, and gives why it refused, if it did. */
export function refusalOf(check: () => void): string | undefined {
  try {
    check()
    return undefined
  } catch (error) {
    if (error instanceof Refused) return error.message.trim()
    throw error
  }
}
