/**
 * The answers of `research.list` and `research.show`: the fields of each `research` Work, read off its record, its Task and
 * its final text. The form of that text is what the Workflow `research` asks of its synthesis and what the citation
 * Workers write; a part that a text does not have is absent. What an ended Work gave is stored, and read once.
 */
import { ApiError, type Params, type Result } from '@system/api'
import type { Artifacts } from '@system/artifacts'
import { FOUND_EARLIER, linesOf, quotationsOf } from '@system/verification/quotations'
import { scheduleKey, type Facts } from '@system/work'
import { told } from '@system/work/report'
import { composed } from './private.ts'
import { first, flat } from './question.ts'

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
/** The label, the verdict or both can stand in emphasis or backticks; what the match leaves of the line is said beside. */
const EVIDENCE = /^[*_`]*Evidence[*_`]*:[*_`\s]*(partly found|not found|found)(?![a-z])[*_`]*[.,:;]?[*_`]*[\s—–:;,.-]*/i
const OUTCOME = /^Decision: (change needed|no change needed|cannot tell)$/
const POINTS = /^Evidence: (\d+) of ([1-9]\d{0,2}) found(?:; missing: (.+))?$/
/** A line that means to be the summary, in the plain form or not. */
const SUMMARY = /^[\W_]*Evidence[\W_]*:/i
/** A `*` that is no part of a path pattern such as `src/**` or `*.ts`, or a `_` that is not inside a word. */
const EMPHASIS = /(?<=[^\s/*])\*|\*(?![\s/*]|\.\w|$)|(?<!\w)_|_(?!\w)/
/** The text without the marks that `linesOf` puts before what a code fence holds. */
const withoutMarks = (text: string) => text.replace(/^\0/gm, '')

/** The lines without quotations and their `Source:` lines. */
const prose = (lines: string[]) => lines.filter((line) => !isQuotation(line) && !line.trimStart().startsWith('Source:'))
const joined = (lines: string[]) =>
  prose(lines)
    .join('\n')
    .replace(/\n{2,}/g, '\n\n')
    .trim()

/** The text of a report and the block that the citation check wrote below it, which is empty where there is none. */
function halvesOf(text: string): { body: string; block: string } {
  const at = text.lastIndexOf('\n\n---\nCitation check (')
  return { body: (at < 0 ? text : text.slice(0, at)).replaceAll('\r\n', '\n'), block: at < 0 ? '' : text.slice(at) }
}
/** What the block says: how it numbered the passages, the state of each number, and each page that did not open with why. */
function checkedIn(block: string) {
  const states = new Map<number, 'found' | 'not found'>()
  const unopened = new Map<string, string>()
  for (const line of block.split('\n')) {
    const listed = /^- (found|not found): \[[^\s\]]+:(\d+)\]/.exec(line)
    if (listed) states.set(Number(listed[2]), listed[1] as 'found' | 'not found')
    const closed = /^- not opened: (\S+) \((.*)\)$/.exec(line)
    // The first says what the check met at the address; a later one can say only that a limit was reached.
    if (closed && !unopened.has(closed[1]!)) unopened.set(closed[1]!, closed[2]!)
  }
  return { version: Number(/^\s*---\nCitation check \(citations, version (\d+)\)/.exec(block)?.[1] ?? 0), states, unopened }
}
/** The quotations with the lines they stand in. A check below version 6 numbers what a code fence holds too. */
function quotedIn(body: string, version: number) {
  const lines = version < 6 ? body.split('\n') : linesOf(body)
  return { lines, quotations: quotationsOf(lines) }
}

/** Each passage with the state that the check gave its number; a quotation without words has a number too. */
function citationsOf(body: string, block: string): Shown['citations'] {
  const { version, states, unopened } = checkedIn(block)
  return quotedIn(body, version)
    .quotations.flatMap(({ runs, address: source }) => runs.map((lines) => ({ quote: lines.map((line) => line.slice(1).trim()).join('\n'), source })))
    .map(({ quote, source }, index): Shown['citations'][number] => {
      const reason = source === undefined ? undefined : unopened.get(source)
      const state = states.get(index + 1) ?? (reason === undefined ? 'unchecked' : 'not opened')
      return { quote, ...(source === undefined ? {} : { source }), state, ...(state === 'not opened' ? { reason: reason! } : {}) }
    })
    .filter(({ quote }) => quote)
}

/** The report above the block, and the addresses that the check could not open. */
export function answerOf(text: string): { body: string; unopened: string[] } {
  const { body, block } = halvesOf(text)
  return { body, unopened: [...checkedIn(block).unopened.keys()] }
}
/** The most characters of a claim, and of its quotation. */
const CLAIM = 1000
const QUOTE = 600
/** What stands over a quotation and is no claim: the two lines of the opening and the heading of the last section. */
const NO_CLAIM = /^(?:Decision|Evidence):|^(?:#+ )?(?:Findings|Phát hiện)$/
/**
 * The claims of a report: the line above a quotation, the words of all of it, and its address. One is taken when the check found each
 * passage of the quotation, or lists it as missing and says that an earlier check found what it misses. Of two with the same words the
 * later counts, for the opening sums up what returns under its own claim.
 */
export function claimsIn(text: string): { says: string; quote: string; source: string }[] {
  const { body, block } = halvesOf(text)
  const { version, states, unopened } = checkedIn(block)
  const foundEarlier = block.split('\n').includes(FOUND_EARLIER)
  const { lines, quotations } = quotedIn(body, version)
  const found = new Map<string, { says: string; quote: string; source: string }>()
  const opened = new Map(quotations.map((one) => [one.start, one]))
  let says = ''
  let number = 0
  /** The passages since the last claim or address: quotations with only empty lines between them have the address below the last. */
  let words: string[] = []
  let lost = false
  for (let i = 0; i < lines.length; i++) {
    const quotation = opened.get(i)
    if (!quotation) {
      const line = lines[i]!.replace(/^\0/, '').trim()
      if (line === '') continue
      words = []
      lost = false
      if (!NO_CLAIM.test(line) && !line.startsWith('Source:')) says = first(line.replace(/^(?:[-*•]|\d+[.)])\s+/, ''), CLAIM)
      continue
    }
    i = quotation.end - 1
    const isFound = (state?: string) => state === 'found' || (foundEarlier && (state !== undefined || unopened.has(quotation.address ?? '')))
    for (const run of quotation.runs) {
      number++
      const passage = run.map((line) => line.replace(/^>+/, '').trim()).filter(Boolean)
      words.push(...passage)
      if (passage.length && !isFound(states.get(number))) lost = true
    }
    if (!lines[i]!.trimStart().startsWith('Source:')) continue
    if (says && words.length && !lost && quotation.address !== undefined) {
      const quote = first(words.join(' '), QUOTE)
      // Put anew, so that it stands where it came last.
      found.delete(flat(quote))
      found.set(flat(quote), { says, quote, source: quotation.address })
    }
    words = []
    lost = false
  }
  return [...found.values()]
}

const level = (line: string) => /^#*/.exec(line)![0].length
const NUMBERED = /^#{1,6}\s+[*_]*(\d+)[.)]\s/
const FINDINGS = /^#{1,6}\s+(?:\d+[.)]\s+)?[*_]*Findings\b/i
/** Such a heading with no further words. */
const ALONE = new RegExp(`${FINDINGS.source}[^\\p{L}\\p{N}]*$`, 'iu')

/**
 * The lines below the heading `Findings`, the first of the shallowest level, up to the next one of its level or above.
 * Of one level, a heading with no further words comes before one with more, as a report asks for one that says only that.
 * Headings of its level that are numbered from 1 are part of the section. A title (`#`) with more words than
 * that one is no such heading when one without comes below it.
 */
function sectionOf(lines: string[]): string[] | undefined {
  const alone = lines.findLastIndex((line) => ALONE.test(line))
  let heading = -1
  for (const [i, line] of lines.entries()) {
    if (!FINDINGS.test(line) || (i < alone && level(line) === 1 && !ALONE.test(line))) continue
    const best = lines[heading]
    if (best === undefined || level(line) < level(best) || (level(line) === level(best) && ALONE.test(line) && !ALONE.test(best))) heading = i
  }
  if (heading < 0) return undefined
  const depth = level(lines[heading]!)
  let end = heading + 1
  for (let numbered = false; end < lines.length; end++) {
    const line = lines[end]!
    if (!isHeading(line) || level(line) > depth) continue
    const number = level(line) === depth ? NUMBERED.exec(line)?.[1] : undefined
    if (number === undefined || !(numbered || number === '1')) break
    numbered = true
  }
  return lines.slice(heading + 1, end)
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
  const outcome = whole(first) ? (OUTCOME.exec(lines[first]!)?.[1] as Shown['outcome']) : undefined
  const start = outcome === undefined ? first : wordsFrom(first + 1)
  const end = lines.findIndex((line, i) => i >= start && (isHeading(line) || isOtherHeading(line, lines[i - 1])))
  const summaries = lines.flatMap((line, i) => (i >= start && (end < 0 || i < end) && SUMMARY.test(line) ? [i] : []))
  const [summary] = summaries
  const points = summaries.length === 1 && summary! > start && whole(summary!) ? pointsOf(lines[summary!]!) : undefined
  return { start, summary: points ? summary! : -1, ...(outcome === undefined ? {} : { outcome }), ...(points ? { points } : {}) }
}

/**
 * The label that a line of evidence begins with, and what it says beside. As with a count, `found` is given only by a
 * line that is whole and says nothing more: words after it can take it back.
 */
function labelOf(lines: string[], at: number): Pick<Shown, 'evidence' | 'missing'> {
  const line = lines[at]?.trim() ?? ''
  const [whole, label] = EVIDENCE.exec(line) ?? []
  if (whole === undefined) return {}
  const evidence = label!.toLowerCase() as NonNullable<Shown['evidence']>
  const missing = line.slice(whole.length)
  if (evidence === 'found' && (missing || lines[at + 1]?.trim())) return {}
  return { evidence, ...(missing ? { missing } : {}) }
}

/** What a final text says, field by field; `counted` when its Workflow asks for an outcome and a count. `findings` is the section of that name as it was written, and `note` says why there is none. */
export function readResult(
  text: string,
  counted: boolean,
): Pick<Shown, 'outcome' | 'points' | 'conclusion' | 'evidence' | 'missing' | 'findings' | 'citations' | 'note'> {
  const { body, block } = halvesOf(text)
  const lines = linesOf(body, true)
  // A title may stand first.
  const { start, summary, ...opening } = counted
    ? openingOf(lines)
    : {
        start: lines.findIndex((line) => line.trim() && !isHeading(line)),
        summary: lines.findIndex((line) => EVIDENCE.test(line.trim())),
      }
  const label = counted ? {} : labelOf(lines, summary)
  // A line that gives nothing stays in the conclusion, where a reader sees it.
  const evidence = counted || label.evidence ? summary : -1
  const end = lines.findIndex((line, i) => i > start && start >= 0 && (i === evidence || isHeading(line)))
  const conclusion = start < 0 || start === evidence ? '' : withoutMarks(joined(lines.slice(start, end < 0 ? undefined : end)))
  const section = sectionOf(lines)
  const findings = section && withoutMarks(section.slice(section.findIndex((line) => line.trim())).join('\n')).trimEnd()
  const note = section === undefined ? 'the final text has no section Findings' : findings ? undefined : 'the section Findings of the final text is empty'
  return {
    ...opening,
    ...(conclusion ? { conclusion } : {}),
    ...label,
    ...(findings ? { findings } : {}),
    ...(note === undefined ? {} : { note }),
    citations: citationsOf(body, block),
  }
}

const admission = ({ events }: Work) => (events[0]?.type === 'admitted' ? events[0] : undefined)
/** The topic it was submitted with; else what its key names: the Schedule that asked, or in `reports/<project>/<topic>--<question>.yml/...`, which stored Works have, the Topic. */
const topicOf = (work: Work) =>
  admission(work)?.topic ??
  /^(?:schedule\/([^/]+)\/|reports\/[^/]+\/(.+?)--)/
    .exec(admission(work)?.key ?? '')
    ?.slice(1)
    .find(Boolean)

/** The steps of a Work that ask a Worker for one of these. */
export const reportSteps = (work: Work, ...capabilities: string[]) =>
  new Set(admission(work)?.workflow.steps.flatMap((step) => (step.kind === 'worker' && capabilities.includes(step.capability) ? [step.id] : [])))

function answeredBy(work: Work): string[] {
  const reports = reportSteps(work, 'research.investigate', 'brainstorm.idea')
  return [
    ...new Set(
      work.view.steps.filter(({ id }) => reports.has(id)).flatMap(({ attempts }) => attempts.find(({ status }) => status === 'succeeded')?.worker ?? []),
    ),
  ]
}

/** What the record says without a text. */
function recorded(work: Work) {
  const { view } = work
  const topic = topicOf(work)
  const endedAt = work.events.findLast(({ type }) => type === 'terminal')?.at
  return {
    work: view.id,
    status: view.status,
    ...(view.project === undefined ? {} : { project: view.project }),
    ...(topic === undefined ? {} : { topic }),
    admittedAt: view.admittedAt,
    ...(endedAt === undefined ? {} : { endedAt }),
    answeredBy: answeredBy(work),
    ...(view.reason === undefined ? {} : { reason: view.reason }),
  }
}

const cut = (text: string) => {
  const characters = [...text]
  return characters.length > CONCLUSION ? `${characters.slice(0, CONCLUSION - 1).join('')}…` : text
}

/** The names cut together; one of which only the mark of the cut is left goes. */
const cutNames = (names: string[]) =>
  names.length
    ? cut(names.join('\n'))
        .split('\n')
        .filter((name, i) => name !== '…' || names[i] === name)
    : []

const isResearch = ({ view }: Work) => view.workflow.id === 'research'
/** Ideas that a Schedule asks for are sorted as the results of research are; one brainstorm asked for by hand is not. By the key alone: a replay can be read too. */
const isResult = (work: Work) => isResearch(work) || (work.view.workflow.id === 'brainstorm' && scheduleKey({ key: admission(work)?.key }) !== null)

/** Whether the Workflow asks for an outcome and a count of points, in place of the label that says whether evidence was found. */
const isCounted = (work: Work) => isResearch(work) && work.view.workflow.version >= 11
/** Which reader takes a result. Raise a number when that form is read differently, so that what is kept of it is read again. */
const readerOf = (work: Work) => (isCounted(work) ? 15 : 14)

const said = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function textOf(artifacts: Texts, id: string): Promise<string> {
  const read = await artifacts.readText(id)
  if (!read) throw new Error(`this Host holds no Artifact ${id}`)
  return read.text
}

/** What a Work gave, from the store once it has ended. One with a text that cannot be read gives its record alone and a note, and is read again. */
async function fieldsOf(work: Work, artifacts: Texts, store: Store): Promise<Fields> {
  const known = store.fields(work.view.id, readerOf(work))
  if (known) return known
  const { task, result, status } = work.view
  const title = await work.title()
  const record = { ...recorded(work), ...(title === undefined ? {} : { title }), task, ...(result === undefined ? {} : { result }) }
  let fields: Fields
  try {
    // The Task of a Work admitted before Tasks had fields is plain text.
    const asked = admission(work)?.workflow.task === undefined ? {} : (JSON.parse(await textOf(artifacts, task)) as Record<string, unknown>)
    const field = (name: string) => (typeof asked[name] === 'string' ? { [name]: asked[name] } : {})
    const { note, ...read } = readResult(result === undefined ? '' : await textOf(artifacts, result), isCounted(work))
    fields = {
      ...record,
      question: { ...field('goal'), ...field('decides'), ...field('evidence') },
      ...read,
      ...(note !== undefined && status === 'succeeded' ? { note } : {}),
    }
  } catch (error) {
    return { ...record, question: {}, citations: [], note: `a text of this Work could not be read: ${said(error)}` }
  }
  if (fields.endedAt !== undefined) {
    try {
      await store.keep(fields, readerOf(work))
    } catch (error) {
      // The answer was read; the next read tries to keep it again.
      process.stderr.write(`research: what the result ${fields.work} says could not be kept: ${said(error)}\n`)
    }
  }
  return fields
}

/** A text as a search compares it: in lower case and one Unicode form. */
const searched = (text: string) => composed(text).toLowerCase()

const newestFirst = ({ view: a }: Work, { view: b }: Work) =>
  a.admittedAt < b.admittedAt ? 1 : a.admittedAt > b.admittedAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/** What became of a result: its mark, or that it has waited too long for one. */
function became(work: Work, store: Store, now: number): Pick<Shown, 'handled' | 'overdue'> {
  const handled = store.handled(work.view.id)
  if (handled) return { handled }
  const { endedAt, status } = recorded(work)
  // A replay asks a question again to compare Workers: nobody waits for its answer.
  return work.view.replay === undefined && status === 'succeeded' && endedAt !== undefined && now - Date.parse(endedAt) > store.overdueMs
    ? { overdue: true }
    : {}
}

/** The same as an answer gives it, one of `sharing` results. Another device reads the answer, and may have written the note. The store keeps it whole. */
function becameTold(work: Work, store: Store, now: number, sharing = 1): Pick<Shown, 'handled' | 'overdue'> {
  const { handled, ...rest } = became(work, store, now)
  return handled ? { handled: { ...handled, ...(handled.note === undefined ? {} : { note: told(handled.note, sharing) }) } } : rest
}

/** Of each Project, the topics that its results name, each with how many of them succeeded and the day in UTC of the last that did. */
export type TopicResults = Map<string, Map<string, { results: number; last?: string }>>
export function topicResults(works: readonly Work[]): TopicResults {
  const projects: TopicResults = new Map()
  for (const work of works) {
    const { project, status, replay } = work.view
    const topic = topicOf(work)
    if (project === undefined || topic === undefined || replay !== undefined || !isResult(work)) continue
    const topics = projects.get(project) ?? new Map<string, { results: number; last?: string }>()
    projects.set(project, topics)
    const { results, last = '' } = topics.get(topic) ?? { results: 0 }
    const day = status === 'succeeded' ? recorded(work).endedAt?.slice(0, 10) : undefined
    const latest = day !== undefined && day > last ? day : last
    topics.set(topic, { results: results + (status === 'succeeded' ? 1 : 0), ...(latest === '' ? {} : { last: latest }) })
  }
  return projects
}

/** A result as the rounds of a Topic look for it, newest first. `scheduled`: a Schedule asked for it. The title is told of these alone, which no topic names. */
export interface Row {
  work: string
  key: string
  topic?: string
  scheduled: boolean
  status: string
  admittedAt: string
  title?: string
}
/** The results of a Project, which `research.list` has too. `titleOf` gives the title of a Work. */
export async function rowsOf(works: readonly Work[], project: string, titleOf: (work: Work) => Promise<string | undefined>): Promise<Row[]> {
  const rows: Row[] = []
  for (const work of works.filter((one) => one.view.project === project && one.view.replay === undefined && isResult(one)).sort(newestFirst)) {
    const key = admission(work)?.key ?? ''
    const topic = topicOf(work)
    const scheduled = scheduleKey({ key }) !== null
    const title = scheduled ? await titleOf(work) : undefined
    const { id, status, admittedAt } = work.view
    rows.push({ work: id, key, ...(topic === undefined ? {} : { topic }), scheduled, status, admittedAt, ...(title === undefined ? {} : { title }) })
  }
  return rows
}

export async function listResearch(
  works: readonly Work[],
  artifacts: Texts,
  store: Store,
  { project, topic, status, handled, since, until, text, after, limit }: Params<'research.list'>,
  now = Date.now(),
): Promise<Result<'research.list'>> {
  const from = since === undefined ? -Infinity : Date.parse(since)
  const to = until === undefined ? Infinity : Date.parse(until)
  const asked = works
    .filter((work) => {
      const admitted = Date.parse(work.view.admittedAt)
      if (
        !isResult(work) ||
        work.view.replay !== undefined ||
        admitted < from ||
        admitted >= to ||
        (project !== undefined && work.view.project !== project) ||
        (status !== undefined && work.view.status !== status) ||
        (topic !== undefined && topicOf(work) !== topic)
      )
        return false
      const is = became(work, store, now)
      return (
        handled === undefined ||
        (handled === 'yes'
          ? is.handled !== undefined
          : handled === 'overdue'
            ? is.overdue === true
            : is.handled === undefined && work.view.status === 'succeeded')
      )
    })
    .sort(newestFirst)
  // By place, not by presence: the result a page ended with may have been marked since.
  const last = after === undefined ? undefined : researchWork(works, after)
  const next = last === undefined ? 0 : asked.findIndex((work) => newestFirst(last, work) < 0)
  const start = next < 0 ? asked.length : next
  const words = text === undefined ? undefined : searched(text)
  const fits: { work: Work; fields: Fields }[] = []
  // One more than the page tells whether another follows.
  for (let i = start; i < asked.length && fits.length <= limit; i += AT_ONCE) {
    const read = await Promise.all(
      asked.slice(i, i + AT_ONCE).map(async (work) => {
        const fields = await fieldsOf(work, artifacts, store)
        if (words === undefined) return { work, fields, fits: true }
        try {
          const whole = fields.result === undefined ? '' : await textOf(artifacts, fields.result)
          return { work, fields, fits: searched(`${fields.title ?? ''}\n${whole}`).includes(words) }
        } catch (error) {
          // It may hold the words: it is listed, and says so.
          const note = [...(fields.note === undefined ? [] : [fields.note]), `the final text could not be searched: ${said(error)}`].join('; ')
          return { work, fields: { ...fields, note }, fits: true }
        }
      }),
    )
    fits.push(...read.filter(({ fits }) => fits))
  }
  const page = fits.slice(0, limit)
  const results = page.map(
    ({
      work,
      fields: { question: _question, missing: _missing, task: _task, result: _result, findings: _findings, conclusion, points, citations, ...fields },
    }) => {
      return {
        ...fields,
        ...becameTold(work, store, now, page.length),
        ...(conclusion === undefined ? {} : { conclusion: cut(conclusion) }),
        ...(points === undefined ? {} : { points: { ...points, missing: cutNames(points.missing) } }),
        citations: { found: citations.filter(({ state }) => state === 'found').length, total: citations.length },
      }
    },
  )
  return { results, ...(fits.length > limit ? { next: results.at(-1)!.work } : {}) }
}

/** The Work `id` with a result of research, or the refusal that says what it is instead. */
export function researchWork(works: readonly Work[], id: string): Work {
  const work = works.find(({ view }) => view.id === id)
  if (!work) throw new ApiError('not_found', `this Host holds no Work ${id}`)
  if (!isResult(work))
    throw new ApiError('refused', `Work ${id} is of the Workflow ${work.view.workflow.id}, not research or a brainstorm of a Schedule; see it with work.show`)
  return work
}

export async function showResearch(works: readonly Work[], artifacts: Texts, store: Store, id: string, now = Date.now()): Promise<Shown> {
  const work = researchWork(works, id)
  return { ...(await fieldsOf(work, artifacts, store)), ...becameTold(work, store, now) }
}
