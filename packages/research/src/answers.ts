/** What a round takes out of the answers of its Questions before it is judged: the claims, the proposals of the Workers and the sites that did not open. */
import { isAddress } from './learning.ts'
import { first, flat, line, site, type Asked } from './question.ts'
import { answerOf, claimsIn } from './results.ts'

/** The most claims of one answer, and of one from before the outline. */
const CLAIMS = 30
const CLAIMS_BEFORE = 12
/** The most lines NEXT and MEASURE of one answer that count. */
const PROPOSALS = 2
/** No such line is longer, and to look for links in one takes time that grows with the square of its length. */
const LONGEST = 4000
/** From this share of common words on, two titles ask the same. */
const SAME = 0.75

export interface Claim {
  says: string
  quote: string
  source: string
  point: string
  work: string
  /** Who read the page that the quotation is from. */
  workers: string[]
  day: string
}
export interface Proposal {
  kind: string
  point: string
  ask: string
  raised: string
  first: string
  changes: string
  work: string
  worker: string
}
/** The final text of a Question, where it has one, and the answer of each website Worker before they were joined. */
export interface Answer {
  result?: string
  reports: { worker: string; text: string }[]
}
export interface Gathered {
  claims: Record<string, Claim>
  proposals: Record<string, Proposal>
  closed: string[]
}

/** How much two texts say the same: the share of the words of the shorter one that both have, 0 to 1. */
export function alike(one: string, other: string): number {
  const [a, b] = [one, other].map((text) => new Set(flat(text).split(' ').filter(Boolean))) as [Set<string>, Set<string>]
  return [...a].filter((word) => b.has(word)).length / Math.max(1, Math.min(a.size, b.size))
}
/** Whether two titles ask the same. */
export const isAlike = (one: string, other: string) => alike(one, other) >= SAME

/** The lines NEXT and MEASURE of an answer. A website may turn an address into a Markdown link. */
export function proposalsIn(text: string): Omit<Proposal, 'work' | 'worker'>[] {
  const found: Omit<Proposal, 'work' | 'worker'>[] = []
  for (const written of text.split('\n')) {
    const [, kind, rest] = /^[\s>*`\-\d.]*(NEXT|MEASURE)[^\p{L}\p{N}_]*\|(.*)/u.exec(written.slice(0, LONGEST).replaceAll('\\|', '|')) ?? []
    if (kind === undefined) continue
    const cells = rest!.split('|').map((cell) => cell.replace(/\[[^[\]]*\]\((https?:\/\/[^)]*)\)/g, '$1').replace(/^[ *`]+|(?<![ *`])[ *`]+$/g, ''))
    const point = /^P\d+(?![\p{L}\p{N}_])/u.exec(cells[0]!)?.[0]
    if (cells.length < 5 || point === undefined || cells[1]!.length <= 15) continue
    const [, ask, raised, open, changes] = cells as [string, string, string, string, string]
    found.push({ kind: kind.toLowerCase(), point, ask: first(ask, 300), raised: first(raised, 300), first: first(open, 300), changes: first(changes, 400) })
    if (found.length === PROPOSALS) break
  }
  return found
}

/** Each https address of a text, without the marks that end a sentence or a link after it. */
const addressesIn = (text: string) =>
  [...text.matchAll(/https:\/\/[^\s<>"'`|()[\]\\]+/g)].map(([address]) => address.replace(/(?<![.,;:!?*_])[.,;:!?*_]+$/, ''))

/**
 * Takes the answers of a round together, and notes at each Question what it gave. `last` is the number of the last claim there is.
 * What it gives is the same for the same answers, whenever it is asked.
 */
export function gathered(questions: readonly Asked[], answers: ReadonlyMap<Asked, Answer>, last: number, day: string): Gathered {
  const claims: Gathered['claims'] = {}
  const proposals: Gathered['proposals'] = {}
  const closed = new Set<string>()
  let count = last
  for (const one of questions) {
    const answer = answers.get(one)
    if (answer?.result === undefined || one.work === undefined) {
      one.gave = 'no answer'
      continue
    }
    const { work } = one
    const reports = answer.reports.map(({ worker, text }) => ({ worker, ...answerOf(text) }))
    one.workers = reports.map(({ worker }) => worker)
    const pages = new Set(one.pages)
    for (const { worker, body, unopened } of reports) {
      for (const address of unopened) {
        pages.add(address)
        const name = site(address)
        if (name) closed.add(name)
      }
      for (const address of addressesIn(body)) pages.add(address)
      for (const next of proposalsIn(body))
        if (!Object.values(proposals).some(({ ask }) => isAlike(ask, next.ask))) proposals[`N${Object.keys(proposals).length + 1}`] = { ...next, work, worker }
    }
    one.pages = [...pages].sort()
    const found = claimsIn(answer.result)
    const words = reports.map(({ worker, body }) => ({ worker, words: flat(body) }))
    for (const claim of found.slice(0, one.by === 'before' ? CLAIMS_BEFORE : CLAIMS)) {
      // The page takes no other address as a source.
      if (claim.source.includes('(') || !isAddress(claim.source)) continue
      const begin = flat(first(claim.quote, 80))
      claims[`C${++count}`] = {
        ...claim,
        says: line(claim.says),
        point: one.point ?? '?',
        work,
        workers: words.filter((report) => report.words.includes(begin)).map(({ worker }) => worker),
        day,
      }
    }
    one.gave = `${found.length} claims with a found quotation`
  }
  return { claims, proposals, closed: [...closed].sort() }
}
