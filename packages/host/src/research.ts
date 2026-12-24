/**
 * The answers of `research.list` and `research.show`: the fields of each `research` Work, read off its record, its Task and
 * its final text when asked. The form of that text is what the Workflow `research` asks of its synthesis and what the
 * citation Workers write; a part that a text does not have is absent. Nothing is stored.
 */
import { ApiError, type Params, type Result } from '@system/api'
import type { Artifacts } from '@system/artifacts'
import type { Facts } from '@system/work'

type Work = Facts['works'][number]
type Shown = Result<'research.show'>
type Texts = Pick<Artifacts, 'readText'>

/** The most characters of a conclusion, and of a missing point, in the list. */
const CONCLUSION = 400
/** How many final texts are read at once. */
const AT_ONCE = 32

const isQuotation = (line: string) => line.trimStart().startsWith('>')
const isHeading = (line: string) => /^#{1,6}\s/.test(line)
/** The label, the verdict or both can stand in emphasis or backticks. */
const EVIDENCE = /^[*_`]*Evidence[*_`]*:[*_`]*\s*[*_`]*(partly found|not found|found)(?![a-z])[*_`]*[.,:;]?[*_`]*[\s—–:;,.-]*(.*)$/i
/** The first version of the Workflow that asks for an outcome and a count in place of the label. */
const COUNTED = 11
// In both, one class takes marks and spaces together: a long run of them is then read once.
const OUTCOME = /^[*_`]*Decision[*_`\s]*:[*_`\s]*(change needed|no change needed|cannot tell)[*_`\s.]*$/i
const POINTS = /^[*_`]*Evidence[*_`\s]*:[*_`\s]*(\d{1,3}) of (\d{1,3})(?: points)? found(?:[*_`\s;:,.—–-]*missing[*_`\s]*:(.*)|[*_`\s.]*)$/i
/** What the Host writes in place of a statement or a quotation that no check found, as an item of a list or alone. */
const LEFT_OUT = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?Left out: a (?:statement|passage|quotation)\b/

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
      const source = /https?:\/\/[^\s<>[\]"]+/.exec(line)?.[0].replace(/[.,;:!?]+$/, '')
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

/**
 * The findings of their section. In the part before a heading below it and in the part of each such heading: one for each
 * item of its list; without a list, one for each paragraph, or one for the heading with its text.
 */
function findingsOf(lines: string[]): string[] {
  const parts: string[][] = [[]]
  for (const line of lines) {
    if (isHeading(line)) parts.push([line])
    else if (!LEFT_OUT.test(line)) parts.at(-1)!.push(line)
  }
  return parts.flatMap((part) => {
    const title = part.find(isHeading)
    const text = joined(title === undefined ? part : part.slice(1))
    const [before, ...items] = text.split(/^(?:[-*+]|\d+[.)])\s+/m)
    // What leads into a list is no finding of its own.
    if (items.length > 0) return before!.trim().endsWith(':') ? items : [...before!.split(/\n\n/), ...items]
    return title === undefined ? text.split(/\n\n/) : [`${title.replace(/^#+/, '')}\n${text}`]
  }).map((finding) => finding.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** The points a line counts; none where it does not name each missing one, or counts more found than asked. */
function pointsOf(line: string): Shown['points'] {
  const [, found, asked, rest = ''] = POINTS.exec(line) ?? []
  if (found === undefined) return undefined
  // Emphasis that opens before the label can close after the last point, or after `missing:`.
  const named = rest.split('**').length % 2 === 0 ? rest.replace(/^\s*\*\*|\*\*\s*$/, '') : rest
  const missing = named.split(';').map((point) => point.trim().replace(/\.$/, '')).filter((point) => point && !/^none$/i.test(point))
  const points = { found: Number(found), asked: Number(asked), missing }
  return points.asked > 0 && points.found + missing.length === points.asked ? points : undefined
}

/** What a final text says, field by field, in the form that this version of the Workflow asks for. */
export function readResult(text: string, version: number): Pick<Shown, 'outcome' | 'points' | 'conclusion' | 'evidence' | 'missing' | 'findings' | 'citations'> {
  const at = text.lastIndexOf('\n\n---\nCitation check (')
  const body = (at < 0 ? text : text.slice(0, at)).replaceAll('\r\n', '\n')
  const lines = body.split('\n')
  const counted = version >= COUNTED
  const evidence = lines.findIndex((line) => (counted ? pointsOf(line.trim()) !== undefined : EVIDENCE.test(line.trim())))
  const points = counted && evidence >= 0 ? pointsOf(lines[evidence]!.trim()) : undefined
  // A title may stand first.
  const first = lines.findIndex((line) => line.trim() && !isHeading(line))
  const outcome = counted && first >= 0 ? OUTCOME.exec(lines[first]!.trim())?.[1] : undefined
  const start = outcome === undefined ? first : lines.findIndex((line, i) => i > first && line.trim() && !isHeading(line))
  const end = lines.findIndex((line, i) => i > start && start >= 0 && (i === evidence || isHeading(line)))
  const conclusion = start < 0 || start === evidence ? '' : joined(lines.slice(start, end < 0 ? undefined : end))
  const [, found, missing] = counted || evidence < 0 ? [] : EVIDENCE.exec(lines[evidence]!.trim())!
  const heading = lines.findLastIndex((line) => /^#{1,6}\s+(?:\d+[.)]\s+)?[*_]*Findings\b/i.test(line))
  const after = heading < 0 ? [] : lines.slice(heading + 1)
  const depth = (line: string) => /^#*/.exec(line)![0].length
  const next = after.findIndex((line) => isHeading(line) && depth(line) <= depth(lines[heading]!))
  const findings = heading < 0 ? [] : findingsOf(next < 0 ? after : after.slice(0, next))
  return {
    ...(outcome === undefined ? {} : { outcome: outcome.toLowerCase() as NonNullable<Shown['outcome']> }),
    ...(points === undefined ? {} : { points }),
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

function answeredBy(work: Work): string[] {
  const reports = new Set(admission(work)?.workflow.steps.flatMap((step) => (step.kind === 'worker' && step.capability === 'research.investigate' ? [step.id] : [])))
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

const isResearch = ({ view }: Work) => view.workflow.id === 'research'

export async function listResearch(works: readonly Work[], artifacts: Texts, { project, topic, status, since, until, text, after, limit }: Params<'research.list'>): Promise<Result<'research.list'>> {
  const from = since === undefined ? -Infinity : Date.parse(since)
  const to = until === undefined ? Infinity : Date.parse(until)
  const asked = works
    .filter((work) => {
      const admitted = Date.parse(work.view.admittedAt)
      return isResearch(work) && admitted >= from && admitted < to && (project === undefined || work.view.project === project)
        && (status === undefined || work.view.status === status) && (topic === undefined || topicOf(work) === topic)
    })
    .sort(({ view: a }, { view: b }) => (a.admittedAt < b.admittedAt ? 1 : a.admittedAt > b.admittedAt ? -1 : a.id < b.id ? -1 : 1))
  const start = after === undefined ? 0 : asked.findIndex(({ view }) => view.id === after) + 1
  if (after !== undefined && start === 0) throw new ApiError('not_found', `no result that fits these filters has the ID ${after}`)
  const words = text?.toLowerCase()
  const fits: { work: Work; title: string | undefined; result: string | undefined }[] = []
  // One more than the page tells whether another follows.
  for (let i = start; i < asked.length && fits.length <= limit; i += AT_ONCE) {
    const read = await Promise.all(asked.slice(i, i + AT_ONCE).map(async (work) => ({
      work, title: await work.title(), result: work.view.result === undefined ? undefined : (await artifacts.readText(work.view.result))?.text,
    })))
    fits.push(...read.filter(({ title, result }) => words === undefined || `${title ?? ''}\n${result ?? ''}`.toLowerCase().includes(words)))
  }
  const results = fits.slice(0, limit).map(({ work, title, result }) => {
    const { outcome, points, conclusion, evidence, findings, citations } = readResult(result ?? '', work.view.workflow.version)
    return {
      ...recorded(work), ...(title === undefined ? {} : { title }),
      ...(outcome === undefined ? {} : { outcome }), ...(points === undefined ? {} : { points: { ...points, missing: points.missing.map(cut) } }),
      ...(conclusion === undefined ? {} : { conclusion: cut(conclusion) }),
      ...(evidence === undefined ? {} : { evidence }),
      findings: findings.length, citations: { found: citations.filter(({ state }) => state === 'found').length, total: citations.length },
    }
  })
  return { results, ...(fits.length > limit ? { next: results.at(-1)!.work } : {}) }
}

export async function showResearch(works: readonly Work[], artifacts: Texts, id: string): Promise<Shown> {
  const work = works.find(({ view }) => view.id === id)
  if (!work) throw new ApiError('not_found', `this Host holds no Work ${id}`)
  if (!isResearch(work)) throw new ApiError('refused', `Work ${id} is of the Workflow ${work.view.workflow.id}, not research; see it with work.show`)
  const { task, result } = work.view
  // The Task of a Work admitted before Tasks had fields is plain text.
  const asked = admission(work)?.workflow.task === undefined ? {} : JSON.parse((await artifacts.readText(task))?.text ?? '{}') as Record<string, unknown>
  const field = (name: string) => (typeof asked[name] === 'string' ? { [name]: asked[name] } : {})
  const title = await work.title()
  return {
    ...recorded(work), ...(title === undefined ? {} : { title }),
    question: { ...field('goal'), ...field('decides'), ...field('evidence') },
    ...readResult(result === undefined ? '' : (await artifacts.readText(result))?.text ?? '', work.view.workflow.version),
    task, ...(result === undefined ? {} : { result }),
  }
}
