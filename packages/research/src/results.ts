/**
 * The answers of `research.list` and `research.show`: the fields of each `research` Work, read off its record, its Task and
 * its final text. The form of that text is what the Workflow `research` asks of its synthesis and what the citation
 * Workers write; a part that a text does not have is absent. What an ended Work gave is stored, and read once.
 */
import { ApiError, type Params, type Result } from '@system/api'
import type { Artifacts } from '@system/artifacts'
import { scheduleKey, type Facts } from '@system/work'

type Work = Facts['works'][number]
type Shown = Result<'research.show'>
type Texts = Pick<Artifacts, 'readText'>
/** What a result says, without what became of it. */
export type Fields = Omit<Shown, 'handled' | 'overdue'>
export type Handled = NonNullable<Shown['handled']>

/** What is kept of the results, by Work. */
export interface Store {
  /** Only what this reader wrote. */
  fields(work: string, reader: number): Fields | undefined
  keep(fields: Fields, reader: number): Promise<void>
  handled(work: string): Handled | undefined
  /** A result that succeeded and has no mark this long after its end is overdue. */
  overdueMs: number
}

/** The most characters of a conclusion, and of the missing points together, in the list. */
const CONCLUSION = 400
/** How many final texts are read at once. */
const AT_ONCE = 32

const isQuotation = (line: string) => line.trimStart().startsWith('>')
const isHeading = (line: string) => /^#{1,6}\s/.test(line)
/** The other forms of a heading: spaces before the `#`, or a line of `=` or `-` right below its text. */
const isOtherHeading = (line: string, above = '') => /^ {1,3}#{1,6}\s/.test(line) || (above.trim() !== '' && /^ {0,3}(?:=+|-+)\s*$/.test(line))
/** The label, the verdict or both can stand in emphasis or backticks. */
const EVIDENCE = /^[*_`]*Evidence[*_`]*:[*_`]*\s*[*_`]*(partly found|not found|found)(?![a-z])[*_`]*[.,:;]?[*_`]*[\s—–:;,.-]*(.*)$/i
const OUTCOME = /^Decision: (change needed|no change needed|cannot tell)$/
const POINTS = /^Evidence: (\d+) of ([1-9]\d{0,2}) found(?:; missing: (.+))?$/
/** A line that means to be the summary, in the plain form or not. */
const SUMMARY = /^[\W_]*Evidence[\W_]*:/i
/** A `*` that is no part of a path pattern such as `src/**` or `*.ts`, or a `_` that is not inside a word. */
const EMPHASIS = /(?<=[^\s/*])\*|\*(?![\s/*]|\.\w|$)|(?<!\w)_|_(?!\w)/
/** What the Host writes in place of a statement or a quotation that no check found, as an item of a list or alone. */
const LEFT_OUT = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?Left out: a (?:statement|passage|quotation)\b/

/** A line drawn across the text. */
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
/** The start of an item of a list. */
const ITEM = /^(?:[-*+]|\d+[.)])\s+/
const ITEMS = new RegExp(ITEM.source, 'm')

/** The lines without quotations and their `Source:` lines. */
const prose = (lines: string[]) => lines.filter((line) => !isQuotation(line) && !line.trimStart().startsWith('Source:'))
const joined = (lines: string[]) => prose(lines).join('\n').replace(/\n{2,}/g, '\n\n').trim()

/** Each passage of the quotations, in the order the citation check numbers them; a quotation without words has a number too. */
function passagesOf(lines: string[]): { quote: string; source?: string }[] {
  const all: { quote: string; source?: string }[] = []
  // The passages that still wait for the address below them: quotations with nothing between them share one.
  let open: { quote: string; source?: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (line.startsWith('>')) {
      const words = line.slice(1).trim()
      const inside = i > 0 && isQuotation(lines[i - 1]!)
      const goesOn = inside && lines[i - 1]!.trim().slice(1).trim() !== ''
      if (!inside && !words) {
        let end = i
        while (lines[end]?.trim() === '>') end++
        if (end === lines.length || !isQuotation(lines[end]!)) all.push({ quote: '' })
      }
      if (!words) continue
      if (goesOn) open.at(-1)!.quote += `\n${words}`
      else {
        const passage = { quote: words }
        open.push(passage)
        all.push(passage)
      }
    } else if (line.startsWith('Source:')) {
      const source = /https?:\/\/[^\s<>[\]"]+/.exec(line)?.[0].replace(/(?<![.,;:!?])[.,;:!?]+$/, '')
      if (source !== undefined) for (const passage of open) passage.source = source
      open = []
    } else if (line) open = []
  }
  return all
}

function citationsOf(body: string, block: string): Shown['citations'] {
  const states = new Map<number, 'found' | 'not found'>()
  const unopened = new Map<string, string>()
  for (const line of block.split('\n')) {
    const listed = /^- (found|not found): \[[^\s\]]+:(\d+)\]/.exec(line)
    if (listed) states.set(Number(listed[2]), listed[1] as 'found' | 'not found')
    const closed = /^- not opened: (\S+) \((.*)\)$/.exec(line)
    if (closed) unopened.set(closed[1]!, closed[2]!)
  }
  return passagesOf(body.split('\n')).map(({ quote, source }, index): Shown['citations'][number] => {
    const reason = source === undefined ? undefined : unopened.get(source)
    const state = states.get(index + 1) ?? (reason === undefined ? 'unchecked' : 'not opened')
    return { quote, ...(source === undefined ? {} : { source }), state, ...(state === 'not opened' ? { reason: reason! } : {}) }
  }).filter(({ quote }) => quote)
}

/** Whether the paragraph that ends at this line only leads into what follows: it ends in a colon, and a list or a heading is next. */
function leadsOn(lines: string[], end: number): boolean {
  if (!/:[*_]*\s*$/.test(lines[end]!)) return false
  const next = lines.slice(end + 1).find((line) => line.trim())
  return next !== undefined && (ITEM.test(next) || isHeading(next))
}

/** The lines of a section without each paragraph that only leads into a list or a heading. */
function withoutLeads(lines: string[]): string[] {
  const kept: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const start = i
    if (/^[^\s>#]/.test(lines[i]!) && !ITEM.test(lines[i]!)) {
      while (i + 1 < lines.length && /^[^\s>#]/.test(lines[i + 1]!) && !ITEM.test(lines[i + 1]!)) i++
      if (leadsOn(lines, i)) continue
    }
    kept.push(...lines.slice(start, i + 1))
  }
  return kept
}

const level = (line: string) => /^#*/.exec(line)![0].length

/**
 * The findings of their section: each item of a list and each paragraph. Below a heading of its own the text before a
 * list is one, with the heading. A heading with nothing below it is one too; over a list, a deeper heading or only what
 * the Host left out it is none.
 */
function findingsOf(lines: string[]): string[] {
  const parts: string[][] = [[]]
  for (const line of withoutLeads(lines.filter((line) => !RULE.test(line)))) {
    if (isHeading(line)) parts.push([line])
    else parts.at(-1)!.push(line)
  }
  return parts.flatMap((part, i) => {
    const title = part.find(isHeading)
    const own = (title === undefined ? part : part.slice(1)).filter((line) => !LEFT_OUT.test(line))
    const [before, ...items] = joined(own).split(ITEMS)
    if (title === undefined) return [...before!.split(/\n\n/), ...items]
    const alone = part.slice(1).every((line) => !line.trim()) && level(parts[i + 1]?.[0] ?? '') <= level(title)
    return before!.trim() || alone ? [`${title.replace(/^#+/, '')}\n${before}`, ...items] : items
  }).map((finding) => finding.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** The names of the missing points as they were written; none when one is empty or a mark in them can be emphasis. */
function namesOf(list: string): string[] | undefined {
  const names = list.split(';').map((name) => name.trim())
  if (names.some((name) => !name || EMPHASIS.test(name) || name.split('`').length % 2 === 0)) return undefined
  // `**` before one path and after the same or a later one is two patterns or one emphasis: nothing here tells which.
  const all = names.join(' ')
  const [, ...after] = all.split(/(?<!\S)\*/)
  return after.some((rest) => /\/\*+(?!\S)/.test(rest)) ? undefined : names
}

/** The points that a line counts, when each one asked for is found or named. */
function pointsOf(line: string): Shown['points'] {
  const [, found, asked, list] = POINTS.exec(line) ?? []
  const missing = list === undefined ? [] : namesOf(list)
  return missing && Number(found) + missing.length === Number(asked) ? { found: Number(found), asked: Number(asked), missing } : undefined
}

/**
 * The opening that `research` asks for from version 11 on: where its prose begins, where its summary line is, and what
 * both lines say. A line that is not whole and in the plain form gives nothing, and no other line is taken in its place.
 */
function openingOf(lines: string[]): { start: number; summary: number } & Pick<Shown, 'outcome' | 'points'> {
  const wordsFrom = (from: number) => lines.findIndex((line, i) => i >= from && line.trim() && !isHeading(line))
  const whole = (i: number) => !lines[i + 1]?.trim()
  const first = wordsFrom(0)
  const outcome = whole(first) ? OUTCOME.exec(lines[first]!)?.[1] as Shown['outcome'] : undefined
  const start = outcome === undefined ? first : wordsFrom(first + 1)
  const end = lines.findIndex((line, i) => i >= start && (isHeading(line) || isOtherHeading(line, lines[i - 1])))
  const summaries = lines.flatMap((line, i) => (i >= start && (end < 0 || i < end) && SUMMARY.test(line) ? [i] : []))
  const [summary] = summaries
  const points = summaries.length === 1 && summary! > start && whole(summary!) ? pointsOf(lines[summary!]!) : undefined
  return { start, summary: points ? summary! : -1, ...(outcome === undefined ? {} : { outcome }), ...(points ? { points } : {}) }
}

/** What a final text says, field by field; `counted` when its Workflow asks for an outcome and a count. */
export function readResult(text: string, counted: boolean): Pick<Shown, 'outcome' | 'points' | 'conclusion' | 'evidence' | 'missing' | 'findings' | 'citations'> {
  const at = text.lastIndexOf('\n\n---\nCitation check (')
  const body = (at < 0 ? text : text.slice(0, at)).replaceAll('\r\n', '\n')
  const lines = body.split('\n')
  // A title may stand first.
  const { start, summary: evidence, ...opening } = counted ? openingOf(lines) : {
    start: lines.findIndex((line) => line.trim() && !isHeading(line)), summary: lines.findIndex((line) => EVIDENCE.test(line.trim())),
  }
  const end = lines.findIndex((line, i) => i > start && start >= 0 && (i === evidence || isHeading(line)))
  const conclusion = start < 0 || start === evidence ? '' : joined(lines.slice(start, end < 0 ? undefined : end))
  const [, found, missing] = counted || evidence < 0 ? [] : EVIDENCE.exec(lines[evidence]!.trim())!
  const heading = lines.findLastIndex((line) => /^#{1,6}\s+(?:\d+[.)]\s+)?[*_]*Findings\b/i.test(line))
  const after = heading < 0 ? [] : lines.slice(heading + 1)
  const depth = (line: string) => /^#*/.exec(line)![0].length
  const next = after.findIndex((line) => isHeading(line) && depth(line) <= depth(lines[heading]!))
  const findings = heading < 0 ? [] : findingsOf(next < 0 ? after : after.slice(0, next))
  return {
    ...opening,
    ...(conclusion ? { conclusion } : {}),
    ...(found === undefined ? {} : { evidence: found.toLowerCase() as NonNullable<Shown['evidence']> }),
    ...(missing ? { missing } : {}),
    findings,
    citations: citationsOf(body, at < 0 ? '' : text.slice(at)),
  }
}

const admission = ({ events }: Work) => events[0]?.type === 'admitted' ? events[0] : undefined
/** The Schedule that asked, or the Topic whose Question the command of `reports` asked: both stand in the key. */
const topicOf = (work: Work) => /^(?:schedule\/([^/]+)\/|reports\/[^/]+\/(.+?)--)/.exec(admission(work)?.key ?? '')?.slice(1).find(Boolean)

/** The steps of a Work that ask a Worker for one of these. */
export const reportSteps = (work: Work, ...capabilities: string[]) =>
  new Set(admission(work)?.workflow.steps.flatMap((step) => (step.kind === 'worker' && capabilities.includes(step.capability) ? [step.id] : [])))

function answeredBy(work: Work): string[] {
  const reports = reportSteps(work, 'research.investigate', 'brainstorm.idea')
  return [...new Set(work.view.steps.filter(({ id }) => reports.has(id)).flatMap(({ attempts }) => attempts.find(({ status }) => status === 'succeeded')?.worker ?? []))]
}

/** What the record says without a text. */
function recorded(work: Work) {
  const { view } = work
  const topic = topicOf(work)
  const endedAt = work.events.findLast(({ type }) => type === 'terminal')?.at
  return {
    work: view.id, status: view.status,
    ...(view.project === undefined ? {} : { project: view.project }), ...(topic === undefined ? {} : { topic }),
    admittedAt: view.admittedAt, ...(endedAt === undefined ? {} : { endedAt }),
    answeredBy: answeredBy(work), ...(view.reason === undefined ? {} : { reason: view.reason }),
  }
}

const cut = (text: string) => {
  const characters = [...text]
  return characters.length > CONCLUSION ? `${characters.slice(0, CONCLUSION - 1).join('')}…` : text
}

/** The names cut together; one of which only the mark of the cut is left goes. */
const cutNames = (names: string[]) => (names.length ? cut(names.join('\n')).split('\n').filter((name, i) => name !== '…' || names[i] === name) : [])

const isResearch = ({ view }: Work) => view.workflow.id === 'research'
/** Ideas that a Schedule asks for are sorted as the results of research are; one brainstorm asked for by hand is not. */
const isResult = (work: Work) => isResearch(work) || (work.view.workflow.id === 'brainstorm' && scheduleKey(admission(work) ?? {}) !== null)

/** Whether the Workflow asks for an outcome and a count of points, in place of the label that says whether evidence was found. */
const isCounted = (work: Work) => isResearch(work) && work.view.workflow.version >= 11
/** Which reader takes a result. Raise a number when that form is read differently, so that what is kept of it is read again. */
const readerOf = (work: Work) => (isCounted(work) ? 2 : 1)

/** What a Work gave, from the store once it has ended. */
async function fieldsOf(work: Work, artifacts: Texts, store: Store): Promise<Fields> {
  const known = store.fields(work.view.id, readerOf(work))
  if (known) return known
  const { task, result } = work.view
  // The Task of a Work admitted before Tasks had fields is plain text.
  const asked = admission(work)?.workflow.task === undefined ? {} : JSON.parse((await artifacts.readText(task))?.text ?? '{}') as Record<string, unknown>
  const field = (name: string) => (typeof asked[name] === 'string' ? { [name]: asked[name] } : {})
  const title = await work.title()
  const fields: Fields = {
    ...recorded(work), ...(title === undefined ? {} : { title }),
    question: { ...field('goal'), ...field('decides'), ...field('evidence') },
    ...readResult(result === undefined ? '' : (await artifacts.readText(result))?.text ?? '', isCounted(work)),
    task, ...(result === undefined ? {} : { result }),
  }
  if (fields.endedAt !== undefined) await store.keep(fields, readerOf(work))
  return fields
}

const newestFirst = ({ view: a }: Work, { view: b }: Work) => (a.admittedAt < b.admittedAt ? 1 : a.admittedAt > b.admittedAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** What became of a result: its mark, or that it has waited too long for one. */
function became(work: Work, store: Store, now: number): Pick<Shown, 'handled' | 'overdue'> {
  const handled = store.handled(work.view.id)
  if (handled) return { handled }
  const { endedAt, status } = recorded(work)
  return status === 'succeeded' && endedAt !== undefined && now - Date.parse(endedAt) > store.overdueMs ? { overdue: true } : {}
}

export async function listResearch(works: readonly Work[], artifacts: Texts, store: Store, { project, topic, status, handled, since, until, text, after, limit }: Params<'research.list'>, now = Date.now()): Promise<Result<'research.list'>> {
  const from = since === undefined ? -Infinity : Date.parse(since)
  const to = until === undefined ? Infinity : Date.parse(until)
  const asked = works
    .filter((work) => {
      const admitted = Date.parse(work.view.admittedAt)
      if (!isResult(work) || admitted < from || admitted >= to || (project !== undefined && work.view.project !== project)
        || (status !== undefined && work.view.status !== status) || (topic !== undefined && topicOf(work) !== topic)) return false
      const is = became(work, store, now)
      return handled === undefined || (handled === 'yes' ? is.handled !== undefined : handled === 'overdue' ? is.overdue === true : is.handled === undefined && work.view.status === 'succeeded')
    })
    .sort(newestFirst)
  // By place, not by presence: the result a page ended with may have been marked since.
  const last = after === undefined ? undefined : researchWork(works, after)
  const next = last === undefined ? 0 : asked.findIndex((work) => newestFirst(last, work) < 0)
  const start = next < 0 ? asked.length : next
  const words = text?.toLowerCase()
  const fits: { work: Work; fields: Fields }[] = []
  // One more than the page tells whether another follows.
  for (let i = start; i < asked.length && fits.length <= limit; i += AT_ONCE) {
    const read = await Promise.all(asked.slice(i, i + AT_ONCE).map(async (work) => {
      const fields = await fieldsOf(work, artifacts, store)
      const whole = words === undefined || fields.result === undefined ? '' : (await artifacts.readText(fields.result))?.text ?? ''
      return { work, fields, fits: words === undefined || `${fields.title ?? ''}\n${whole}`.toLowerCase().includes(words) }
    }))
    fits.push(...read.filter(({ fits }) => fits))
  }
  const results = fits.slice(0, limit).map(({ work, fields: { question: _question, missing: _missing, task: _task, result: _result, conclusion, points, findings, citations, ...fields } }) => {
    return {
      ...fields, ...became(work, store, now),
      ...(conclusion === undefined ? {} : { conclusion: cut(conclusion) }),
      ...(points === undefined ? {} : { points: { ...points, missing: cutNames(points.missing) } }),
      findings: findings.length, citations: { found: citations.filter(({ state }) => state === 'found').length, total: citations.length },
    }
  })
  return { results, ...(fits.length > limit ? { next: results.at(-1)!.work } : {}) }
}

/** The Work `id` with a result of research, or the refusal that says what it is instead. */
export function researchWork(works: readonly Work[], id: string): Work {
  const work = works.find(({ view }) => view.id === id)
  if (!work) throw new ApiError('not_found', `this Host holds no Work ${id}`)
  if (!isResult(work)) throw new ApiError('refused', `Work ${id} is of the Workflow ${work.view.workflow.id}, not research or a brainstorm of a Schedule; see it with work.show`)
  return work
}

export async function showResearch(works: readonly Work[], artifacts: Texts, store: Store, id: string, now = Date.now()): Promise<Shown> {
  const work = researchWork(works, id)
  return { ...(await fieldsOf(work, artifacts, store)), ...became(work, store, now) }
}
