/**
 * The findings and insights of each Project: what a sort of research results wrote down, and the few claims that several
 * findings support together. The row keeps and checks them. Which finding is written, closed or acted on is decided by
 * whoever calls: a Coordinator or a program of its own.
 */
import { domainTable, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import { ApiError, projectName, researchFinding, researchInsight, type Params, type Result } from '@system/api'
import { z } from 'zod'

type Finding = z.infer<typeof researchFinding>
type Insight = z.infer<typeof researchInsight>
interface Kept<T> {
  project: string
  entry: T
}
type Table<T> = Pick<KvTable<string, Kept<T>>, 'get' | 'entries' | 'put'>

/** All that one call writes, whole: writing it again changes nothing. */
const written = z
  .object({ project: projectName, findings: z.array(researchFinding), insights: z.array(researchInsight), handled: z.array(z.string()), at: z.string() })
  .strict()
export type Written = z.infer<typeof written>
export const pendingTable = domainTable<string, Written>(written)

export const findingsTable = domainTable<string, Kept<Finding>>(z.object({ project: projectName, entry: researchFinding }).strict())
export const insightsTable = domainTable<string, Kept<Insight>>(z.object({ project: projectName, entry: researchInsight }).strict())

/** No Project name holds a slash. */
const key = (project: string, id: string) => `${project}/${id}`
const numberOf = (id: string) => Number(/\d+$/.exec(id)![0])
const topicOf = (id: string) => id.slice(0, id.lastIndexOf('/'))
const of = <T>(table: Table<T>, project: string): T[] => [...table.entries()].flatMap(([, kept]) => (kept.project === project ? [kept.entry] : []))

export function listFindings(table: Table<Finding>, { project, topic, state, text, after, limit }: Params<'research.findings'>): Result<'research.findings'> {
  const words = text?.toLowerCase()
  const fits = of(table, project).filter(
    (one) =>
      (topic === undefined || topicOf(one.id) === topic) &&
      (state === undefined || one.state === state) &&
      (words === undefined || Object.values(one).join('\n').toLowerCase().includes(words)),
  )
  const order = (a: string, b: string) => (topicOf(a) < topicOf(b) ? -1 : topicOf(a) > topicOf(b) ? 1 : numberOf(a) - numberOf(b))
  // By place, not by presence: the finding a page ended with may have changed its state since.
  const rest = fits.sort((a, b) => order(a.id, b.id)).filter(({ id }) => after === undefined || order(id, after) > 0)
  const findings = rest.slice(0, limit)
  return { findings, ...(rest.length > limit ? { next: findings.at(-1)!.id } : {}) }
}

export function listInsights(table: Table<Insight>, { project, state }: Params<'research.insights'>): Result<'research.insights'> {
  const open = ({ state }: Insight) => state !== 'done' && state !== 'closed'
  return {
    insights: of(table, project)
      .filter((one) => state === 'all' || (state === 'open' ? open(one) : one.state === state))
      .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || numberOf(a.id) - numberOf(b.id)),
  }
}

/** The entry as it will be kept: what is known of it, with the fields given over it. */
function merged<T extends { id: string }>(schema: z.ZodType<T>, what: string, known: T | undefined, id: string, given: Record<string, unknown>): T {
  const fields = Object.fromEntries(Object.entries({ ...known, ...given, id }).filter(([, value]) => value !== null))
  const read = schema.safeParse(fields)
  if (read.success) return read.data
  const wrong = read.error.issues.map(({ path, message }) => `${path.join('.') || 'the entry'}: ${message}`).join('; ')
  throw new ApiError('refused', `${what} ${id} is ${known ? 'not valid with this change' : 'new and not whole'}: ${wrong}`)
}

/** Refuse a finding that loses a result: its writer did not read the one that is there, or means another matter. */
function keepsSeen(there: Finding | undefined, { id, seen }: Finding): void {
  if (!there) return
  const sent = new Set(seen)
  const lost = [...new Set(there.seen)].filter((work) => !sent.has(work))
  if (lost.length > 0)
    throw new ApiError(
      'refused',
      `the seen of finding ${id} leaves out ${lost.join(', ')}, which the finding with this ID has: read it again with research.findings: when yours is the same matter, send the whole seen with yours added; when it is another matter, take an ID that is not used`,
    )
}

/** What a call of `research.record` writes and answers, every entry checked. `marked` tells of a result whether it is handled already. */
export function planned(
  findings: Table<Finding>,
  insights: Table<Insight>,
  { project, entries }: Params<'research.record'>,
  marked: (work: string) => boolean,
): { write: Written; changed: Result<'research.record'> } {
  /** The last number used, by Topic; the one of insights under the empty name. */
  const last = new Map<string, number>()
  const use = (topic: string, id: string) => last.set(topic, Math.max(last.get(topic) ?? 0, numberOf(id)))
  for (const { id } of of(findings, project)) use(topicOf(id), id)
  for (const { id } of of(insights, project)) use('', id)
  const next = (topic: string) => (last.get(topic) ?? 0) + 1
  const newFindings = new Map<string, Finding>()
  const newInsights = new Map<string, Insight>()

  const changed = { findings: [] as string[], insights: [] as string[] }
  /** The IDs this call gave; whoever sends one could not know it. */
  const given = new Set<string>()
  const numbered = (id: string) => (given.add(id), id)
  const asked = (id: string) => {
    if (given.has(id)) throw new ApiError('refused', `${id} is the number that an entry without an id gets in this call: write one of the two later`)
    return id
  }
  for (const { topic, ...fields } of entries.findings ?? []) {
    if (fields.id === undefined && (typeof topic !== 'string' || !topic)) throw new ApiError('refused', 'a finding without an id names its topic')
    if (fields.id !== undefined && topic !== undefined) throw new ApiError('refused', `finding ${String(fields.id)} has its topic in its id: leave topic out`)
    const id = fields.id === undefined ? numbered(`${String(topic)}/F${next(String(topic))}`) : asked(String(fields.id))
    const entry = merged(researchFinding, 'finding', newFindings.get(id) ?? findings.get(key(project, id))?.entry, id, fields)
    if (fields.id === undefined) {
      const { handled = [] } = entries
      // One that names none of the results sorted here can be from any of them.
      const from = [...entry.seen, ...(entry.seen.some((work) => handled.includes(work)) ? [] : handled)].find(marked)
      if (from !== undefined)
        throw new ApiError(
          'refused',
          `a new finding of ${String(topic)} comes from ${from}, a result that is already marked as handled, so it may be kept already: look with research.findings: when it is there, send its id with the whole seen, any new result added; when it is not, send it with an id of its own (<topic>/F<number>, not used yet)`,
        )
    }
    keepsSeen(newFindings.get(id), entry)
    newFindings.set(id, entry)
    use(topicOf(id), id)
    changed.findings.push(id)
  }
  // Only what the call leaves is held against the table: a call that adds results in several entries can be sent again.
  for (const [id, entry] of newFindings) keepsSeen(findings.get(key(project, id))?.entry, entry)
  for (const fields of entries.insights ?? []) {
    const id = fields.id === undefined || fields.id === null ? numbered(`I${next('')}`) : asked(String(fields.id))
    const entry = merged(researchInsight, 'insight', newInsights.get(id) ?? insights.get(key(project, id))?.entry, id, fields)
    const lost = entry.gaps.filter((gap) => !newFindings.has(gap) && !findings.get(key(project, gap)))
    if (lost.length > 0) throw new ApiError('refused', `insight ${id} rests on findings that are not here: ${lost.join(', ')}`)
    newInsights.set(id, entry)
    use('', id)
    changed.insights.push(id)
  }
  return {
    write: { project, findings: [...newFindings.values()], insights: [...newInsights.values()], handled: entries.handled ?? [], at: new Date().toISOString() },
    changed,
  }
}

export async function store(findings: Table<Finding>, insights: Table<Insight>, { project, ...write }: Written): Promise<void> {
  for (const entry of write.findings) await findings.put(key(project, entry.id), { project, entry })
  for (const entry of write.insights) await insights.put(key(project, entry.id), { project, entry })
}
