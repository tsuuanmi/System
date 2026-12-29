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
/** The label, the verdict or both can stand in emphasis or backticks; what the match leaves of the line is said beside. */
const EVIDENCE = /^[*_`]*Evidence[*_`]*:[*_`\s]*(partly found|not found|found)(?![a-z])[*_`]*[.,:;]?[*_`]*[\s—–:;,.-]*/i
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
/** Where a paragraph begins that is not part of the item above it: it is not indented, and no code fence. */
const BELOW_ITEM = /\n\n(?=\S)(?!`{3,}[^`\n]*(?:\n|$)|~{3})/

/** Stands before each line inside a code fence, so that nothing takes it for a heading, an item, a quotation or an empty line. */
const CODE = '\0'
const withoutMarks = (text: string) => text.replace(/^\0/gm, '')
/** What opens a fence, also in an item of a list, and what closes one. */
const FENCE = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(?:(`{3,})[^`]*|(~{3,})[^]*)$/
const FENCE_END = /^\s*(`{3,}|~{3,})\s*$/

const OPENS_QUOTATION = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*>/
/** Whether the citation check takes the lines of a fence from `start` up to `end` for text: the same rule as `holdsSourced` of packages/verification/src/citations.ts. */
function holdsSourced(lines: string[], start: number, end: number): boolean {
  let quoted = false
  let blank = false
  for (let i = start; i < end; i++) {
    const line = lines[i]!
    if (!line.trim()) {
      if (blank) quoted = false
      blank = true
      continue
    }
    if (quoted && /^\s*Source:[^]*https?:\/\/[^\s<>[\]"]/.test(line)) return true
    if (OPENS_QUOTATION.test(line)) quoted = true
    else if (blank) quoted = false
    blank = false
  }
  return false
}

/**
 * The lines with those inside a code fence marked, its last one too. A fence that nothing closes is none: it would hide all below it.
 * As the citation check reads them (`checked`), a fence that holds a quotation with its address is not marked, and one around the whole text goes.
 */
function withCodeMarked(lines: string[], checked = false): string[] {
  // Each line that can close a fence, with the longest mark of each kind from there on: nothing is searched for in vain.
  const ends: { at: number; mark: string; longest: Record<string, number> }[] = []
  let longest: Record<string, number> = { '`': 0, '~': 0 }
  for (let at = lines.length - 1; at >= 0; at--) {
    const mark = FENCE_END.exec(lines[at]!)?.[1]
    if (mark === undefined) continue
    longest = { ...longest, [mark[0]!]: Math.max(longest[mark[0]!]!, mark.length) }
    ends.push({ at, mark, longest })
  }
  ends.reverse()
  const marked = [...lines]
  const first = lines.findIndex((line) => line.trim())
  const last = lines.findLastIndex((line) => line.trim())
  let next = 0
  for (let i = 0; i < lines.length; i++) {
    const [, ticks, tildes] = FENCE.exec(lines[i]!) ?? []
    // A mark longer than 20 counts as 20, as in the citation check: fences in fences around the whole text are then few walks over it.
    const mark = (ticks ?? tildes)?.slice(0, 20)
    if (mark === undefined) continue
    while (next < ends.length && ends[next]!.at <= i) next++
    if (next === ends.length || ends[next]!.longest[mark[0]!]! < mark.length) continue
    while (!ends[next]!.mark.startsWith(mark)) next++
    const end = ends[next]!.at
    if (checked && i === first && end === last) return withCodeMarked(lines.slice(i + 1, end), checked)
    if (checked && holdsSourced(lines, i + 1, end)) i = end
    else
      while (i < end) {
        i++
        marked[i] = CODE + lines[i]
      }
  }
  return marked
}

/** The lines without quotations and their `Source:` lines. */
const prose = (lines: string[]) => lines.filter((line) => !isQuotation(line) && !line.trimStart().startsWith('Source:'))
const joined = (lines: string[]) =>
  prose(lines)
    .join('\n')
    .replace(/\n{2,}/g, '\n\n')
    .trim()

/** The address of a `Source:` line as the citation check reads it: without the marks at its end and the brackets it does not open. */
function addressOf(line: string): string | undefined {
  const address = /https?:\/\/[^\s<>[\]"]+/.exec(line)?.[0]
  if (address === undefined) return undefined
  let closing = address.split(')').length - address.split('(').length
  let end = address.length
  for (; end > 0; end--) {
    const last = address[end - 1]!
    if (last === ')' && closing > 0) closing--
    else if (!'.,;:!?'.includes(last)) break
  }
  return address.slice(0, end)
}

/** Each passage of the quotations, but for marked lines, in the order the citation check numbers them; a quotation without words has a number too. */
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
      const source = addressOf(line)
      if (source !== undefined) for (const passage of open) passage.source = source
      open = []
    } else if (line) open = []
  }
  return all
}

/** From version 6 on the check numbers no quotation in what it takes for code. */
function citationsOf(lines: string[], block: string): Shown['citations'] {
  const states = new Map<number, 'found' | 'not found'>()
  const unopened = new Map<string, string>()
  for (const line of block.split('\n')) {
    const listed = /^- (found|not found): \[[^\s\]]+:(\d+)\]/.exec(line)
    if (listed) states.set(Number(listed[2]), listed[1] as 'found' | 'not found')
    const closed = /^- not opened: (\S+) \((.*)\)$/.exec(line)
    // The first says what the check met at the address; a later one can say only that a limit was reached.
    if (closed && !unopened.has(closed[1]!)) unopened.set(closed[1]!, closed[2]!)
  }
  const version = Number(/^\s*---\nCitation check \(citations, version (\d+)\)/.exec(block)?.[1] ?? 0)
  return passagesOf(version < 6 ? lines : withCodeMarked(lines, true))
    .map(({ quote, source }, index): Shown['citations'][number] => {
      const reason = source === undefined ? undefined : unopened.get(source)
      const state = states.get(index + 1) ?? (reason === undefined ? 'unchecked' : 'not opened')
      return { quote, ...(source === undefined ? {} : { source }), state, ...(state === 'not opened' ? { reason: reason! } : {}) }
    })
    .filter(({ quote }) => quote)
}

/** Whether the paragraph that ends at this line only leads into what follows: it ends in a colon, and a list or a heading is next. */
function leadsOn(lines: string[], end: number): boolean {
  if (!/:[*_]*\s*$/.test(lines[end]!)) return false
  let next = end + 1
  while (next < lines.length && !lines[next]!.trim()) next++
  return next < lines.length && (ITEM.test(lines[next]!) || isHeading(lines[next]!))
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
    for (let k = start; k <= i; k++) kept.push(lines[k]!)
  }
  return kept
}

const level = (line: string) => /^#*/.exec(line)![0].length
const NUMBERED = /^#{1,6}\s+[*_]*(\d+)[.)]\s/
const FINDINGS = /^#{1,6}\s+(?:\d+[.)]\s+)?[*_]*Findings\b/i
/** Such a heading with no further words. */
const ALONE = new RegExp(`${FINDINGS.source}[^\\p{L}\\p{N}]*$`, 'iu')

/**
 * The lines below the heading `Findings`, the first of the shallowest level, up to the next one of its level or above.
 * Of one level, a heading with no further words comes before one with more, as a report asks for one that says only that.
 * Headings of its level that are numbered from 1 are proposals of the section. A title (`#`) with more words than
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

/**
 * The findings of their section: each item of a list, with what is indented under it, and each paragraph. Below a heading of its own the text before a
 * list is one, with the heading. A heading with nothing below it but quotations and `Source:` lines is one too; over a
 * list or a deeper heading it is one only when it is numbered, and over only what the Host left out it is none.
 */
function findingsOf(lines: string[]): string[] {
  const parts: string[][] = [[]]
  for (const line of withoutLeads(lines.filter((line) => !RULE.test(line)))) {
    if (isHeading(line)) parts.push([line])
    else parts.at(-1)!.push(line)
  }
  return parts
    .flatMap((part, i) => {
      const title = part.find(isHeading)
      const own = (title === undefined ? part : part.slice(1)).filter((line) => !LEFT_OUT.test(line)).map((line) => (line.trim() ? line : ''))
      const [before, ...lists] = joined(own).split(ITEMS)
      const items = lists.flatMap((item) => {
        const end = item.search(BELOW_ITEM)
        return end < 0 ? [item] : [item.slice(0, end), ...item.slice(end + 2).split(/\n\n/)]
      })
      if (title === undefined) return [...before!.split(/\n\n/), ...items]
      const alone = prose(part.slice(1)).every((line) => !line.trim()) && level(parts[i + 1]?.[0] ?? '') <= level(title)
      const numbered = NUMBERED.test(title) && (items.length > 0 || !part.some((line) => LEFT_OUT.test(line)))
      return before!.trim() || alone || numbered ? [`${title.replace(/^#+/, '')}\n${before}`, ...items] : items
    })
    .map((finding) => withoutMarks(finding).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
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

/** What a final text says, field by field; `counted` when its Workflow asks for an outcome and a count. `note` says why it has no finding, or none but a line that leads into one. */
export function readResult(
  text: string,
  counted: boolean,
): Pick<Shown, 'outcome' | 'points' | 'conclusion' | 'evidence' | 'missing' | 'findings' | 'citations' | 'note'> {
  const at = text.lastIndexOf('\n\n---\nCitation check (')
  const body = (at < 0 ? text : text.slice(0, at)).replaceAll('\r\n', '\n')
  const lines = withCodeMarked(body.split('\n'))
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
  const findings = findingsOf(section ?? [])
  const leads = findings.length === 1 && /:[*_]*$/.test(findings[0]!) && !section!.some((line) => ITEM.test(line) || isHeading(line))
  const note =
    section === undefined
      ? 'the final text has no section Findings'
      : leads
        ? 'the section Findings of the final text gives only a line that leads into something else'
        : findings.length
          ? undefined
          : 'the section Findings of the final text gives no proposal'
  return {
    ...opening,
    ...(conclusion ? { conclusion } : {}),
    ...label,
    findings,
    ...(note === undefined ? {} : { note }),
    citations: citationsOf(body.split('\n'), at < 0 ? '' : text.slice(at)),
  }
}

const admission = ({ events }: Work) => (events[0]?.type === 'admitted' ? events[0] : undefined)
/** The topic it was submitted with; else the Schedule that asked, or the Topic whose Question the command of `reports` asked: both stand in the key. */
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
const readerOf = (work: Work) => (isCounted(work) ? 13 : 12)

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
    return { ...record, question: {}, findings: [], citations: [], note: `a text of this Work could not be read: ${said(error)}` }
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

/** More marks in a row than words have. To put them in order takes time that grows with the square of their number. */
const MARKS = /(\p{M}{31,})/u
/** A text as a search compares it: in lower case and one Unicode form, but for such a row of marks, which stays as written. */
const searched = (text: string) =>
  text
    .split(MARKS)
    .map((part, i) => (i % 2 ? part : part.normalize('NFC')))
    .join('')
    .toLowerCase()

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
  const results = fits
    .slice(0, limit)
    .map(({ work, fields: { question: _question, missing: _missing, task: _task, result: _result, conclusion, points, findings, citations, ...fields } }) => {
      return {
        ...fields,
        ...became(work, store, now),
        ...(conclusion === undefined ? {} : { conclusion: cut(conclusion) }),
        ...(points === undefined ? {} : { points: { ...points, missing: cutNames(points.missing) } }),
        findings: findings.length,
        citations: { found: citations.filter(({ state }) => state === 'found').length, total: citations.length },
      }
    })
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
  return { ...(await fieldsOf(work, artifacts, store)), ...became(work, store, now) }
}
