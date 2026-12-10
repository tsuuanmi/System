/**
 * `research.citation-check`: check a `sources` Artifact (JSON) against the
 * web as it is at verification time (ADR-0004 decision 13).
 *
 * Format: `{"sources": [{"id", "url", "quote", "claims": [..]}]}`. Each URL
 * is fetched and its text searched for the quote, ignoring markup, Markdown
 * marks, case and whitespace. Verdict: `fail` for a malformed file or too few
 * sources; `pass` when at least `minConfirmedRatio` of the sources are
 * confirmed; `inconclusive` when fewer are (the page may have changed: this
 * never proves what the Worker read). A pass can include unconfirmed quotes:
 * the reason names each with why, and the evidence lists every result with
 * the ratio and threshold used. Criteria pinned without `minConfirmedRatio`
 * mean 1.0: every quote must be found. `citations-v1` (exact match) was
 * removed (2026-11-16): a Work pinned to it cannot be retried, and verifying
 * against it gives an `error` verdict, never a pass; `work replay` reads events only.
 *
 * `citations-v2` (verifier version 4; the criteria name selects it): the quote need only be
 * loosely there (`looseMatch`), the report's `[id]`s and the sources must
 * agree (`completeness`), and a page that cannot be read (HTTP 4xx/5xx, a
 * fetch error) counts neither way: the ratio is over the readable sources, and
 * with none readable the verdict is `inconclusive`.
 *
 * `citations-v3` (verifier version 5): as v2, except that the completeness
 * check ignores text inside inline code and fenced code blocks when it collects
 * the report's `[id]`s. Quote matching is unchanged.
 *
 * `citations-v4` (verifier version 6): as v3, except that the `sources`
 * Artifact must declare `"answered": "full"` (one of `"full"`, `"partial"`,
 * `"none"`): missing or anything other than `"full"` fails the check.
 *
 * `citations-v5` (verifier version 7): as v4, except that a readable source whose quote
 * has a word share of 0 (none of its words found nearby) fails the check, naming it,
 * whatever the ratio. An unreadable source still counts neither way; a partial match
 * below `minWordMatch` stays unconfirmed.
 */
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { MIMEType } from 'node:util'
import { describeIssues, type Artifacts } from '@system/artifacts/contract'
import type { VerifyResult } from '@system/work'
import type { VerifierPort } from '@system/work/contract'
import { z } from 'zod'

export const CITATION_CRITERIA_KIND = { kind: 'citation-criteria', schemaVersion: 1 } as const
export const citationCriteriaSchema = z
  .object({
    name: z.string(),
    minSources: z.number().int().positive(),
    minQuoteChars: z.number().int().positive(),
    fetchTimeoutMs: z.number().int().positive(),
    maxBytes: z.number().int().positive(),
    minConfirmedRatio: z.number().min(0).max(1).optional(),
    /** `citations-v2`: the share of a quote's words that must appear in order near each other; a criteria without it is refused with an `error` verdict. */
    minWordMatch: z.number().min(0).max(1).optional(),
  })
  .strict()
type CitationCriteria = z.infer<typeof citationCriteriaSchema>

const V2_CRITERIA: Omit<CitationCriteria, 'name'> = {
  minWordMatch: 0.8,
  minSources: 1,
  minQuoteChars: 8,
  fetchTimeoutMs: 20_000,
  maxBytes: 2 * 1024 * 1024,
  minConfirmedRatio: 0.5,
}

const sourcesSchema = z
  .object({
    sources: z.array(
      z
        .object({
          id: z.string().min(1),
          url: z
            .string()
            .url()
            .refine((u) => /^https?:\/\//.test(u), 'http or https'),
          quote: z.string(),
          claims: z.array(z.string().min(1)).min(1),
        })
        .strict(),
    ),
  })
  .strict()

const sourcesSchemaV4 = sourcesSchema
  .extend({
    answered: z.enum(['full', 'partial', 'none']).optional(),
  })
  .strict()

export const CITATION_CHECK_KIND = { kind: 'citation-check', schemaVersion: 1 } as const
export const citationCheckSchema = z
  .object({
    problems: z.array(z.string()),
    minConfirmedRatio: z.number().optional(),
    minWordMatch: z.number().optional(),
    confirmedRatio: z.number().optional(),
    results: z.array(
      z
        .object({
          id: z.string(),
          url: z.string(),
          status: z.number().int().nullable(),
          found: z.boolean(),
          contentHash: z.string().optional(),
          error: z.string().optional(),
          /** v2 only: whether the page could be read; the share of the quote's words found (0 to 1); the nearest passage, at most 300 characters. */
          readable: z.boolean().optional(),
          wordRatio: z.number().optional(),
          passage: z.string().optional(),
        })
        .strict(),
    ),
  })
  .strict()
type CheckResult = z.infer<typeof citationCheckSchema>['results'][number]

const INLINE_TAG = /<\/?(?:a|abbr|b|bdi|bdo|cite|code|data|dfn|em|i|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)(?:\s[^>]*)?>/gi

/** Text for matching: scripts and styles removed, inline tags (`a`, `span`, `em`...) removed with nothing because they are not word boundaries, every other tag read as a space, Markdown links reduced to their text and code/emphasis marks dropped, common entities decoded, `|` read as whitespace, case and whitespace folded, and no space before `,.;:!?)`. */
export function normalize(text: string, html = true): string {
  const marked = text.replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/[`*_]/g, '')
  // Tags are markup only in HTML: a page of another media type keeps every `<` and `>` (Item citetext-1).
  const tagless = html
    ? marked
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(INLINE_TAG, '')
        .replace(/<[^>]+>/g, ' ')
    : marked
  return tagless
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[\s|]+/g, ' ')
    .replace(/ ([,.;:!?)])/g, '$1')
    .trim()
    .toLowerCase()
}

const KNOWN_CRITERIA: string[] = ['citations-v2', 'citations-v3', 'citations-v4', 'citations-v5']
const USER_AGENT_V2 = 'System-citation-check/1.0 (+https://github.com/tsuuanmi/System)'
const MAX_PASSAGE = 300

const WORD = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu

/**
 * How much of `quote` (normalised) is on `page` (normalised), loosely: the
 * share of the quote's words that appear in the same order within one window
 * of the page's words, a window being 1.5 x the quote's words long. Words are
 * letters and digits, so punctuation never matters. Per window start the best
 * in-order match is a longest common subsequence. The search is bounded: a
 * window starts only at a page word equal to one of the quote's first
 * `n - ceil(n x minWordMatch) + 1` words (a match reaching `minWordMatch`
 * can skip no more leading words than that), and the page is capped at
 * `maxBytes`. `passage` is the best window's text, cut to 300 characters.
 */
function looseMatch(page: string, quote: string, minWordMatch: number): { ratio: number; passage: string } {
  const q = [...quote.matchAll(WORD)].map((m) => m[0])
  const words = [...page.matchAll(WORD)].map((m) => ({ word: m[0], start: m.index!, end: m.index! + m[0].length }))
  if (!q.length) return { ratio: 0, passage: '' }
  const size = Math.ceil(q.length * 1.5)
  const leading = new Set(q.slice(0, q.length - Math.ceil(q.length * minWordMatch) + 1))
  let best = { matched: 0, from: 0, to: 0 }
  for (let i = 0; i < words.length && best.matched < q.length; i++) {
    if (!leading.has(words[i]!.word)) continue
    const end = Math.min(words.length, i + size)
    // Longest common subsequence of the quote and words[i, end), one row at a time.
    let row = new Array<number>(end - i + 1).fill(0)
    for (const w of q) {
      const next = [0]
      for (let j = 1; j <= end - i; j++) next[j] = words[i + j - 1]!.word === w ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!)
      row = next
    }
    const matched = row[end - i]!
    if (matched > best.matched) best = { matched, from: i, to: end }
  }
  if (!best.matched) return { ratio: 0, passage: '' }
  return { ratio: best.matched / q.length, passage: page.slice(words[best.from]!.start, words[best.to - 1]!.end).slice(0, MAX_PASSAGE) }
}

/** `report` without fenced code blocks (``` or ~~~, closed or running to the end) and inline code spans (a backtick run closed by a run of the same length). */
function stripCode(report: string): string {
  return report.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm, ' ').replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, ' ')
}

/** The `[id]`s a report cites: bracketed ids that are not the text of a Markdown link; with `ignoreCode` (`citations-v3`) not those inside code. */
function citedIds(report: string, ignoreCode: boolean): Set<string> {
  return new Set([...(ignoreCode ? stripCode(report) : report).matchAll(/\[([A-Za-z0-9][\w.-]*)\](?!\()/g)].map((m) => m[1]!))
}

/** What is wrong between a report and its sources, naming the ids; the sources' claims count too. */
function completeness(report: string, sources: z.infer<typeof sourcesSchema>['sources'], ignoreCode = false): string[] {
  const cited = citedIds(report, ignoreCode)
  const known = new Set(sources.map((x) => x.id))
  const problems: string[] = []
  const unknown = [...cited].filter((id) => !known.has(id))
  if (unknown.length) problems.push(`the report cites ${unknown.map((id) => `[${id}]`).join(', ')}, not in sources`)
  const unused = sources.filter((x) => !cited.has(x.id)).map((x) => x.id)
  if (unused.length) problems.push(`sources not cited in the report: ${unused.join(', ')}`)
  const bare = sources.filter((x) => !x.claims.some((c) => c.trim())).map((x) => x.id)
  if (bare.length) problems.push(`sources without a claim: ${bare.join(', ')}`)
  return problems
}

const MAX_REDIRECTS = 10

export interface CitationOptions {
  /** Host names or addresses that may be fetched although internal (`citationInternalHosts`); none by default. */
  internalHosts?: string[]
  /** Every address of a host name (default `dns.lookup`, all addresses); tests give one in code. */
  resolve?: (host: string) => Promise<string[]>
}

const resolveAll = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address)

/** The 16 bytes of an IPv6 address, or undefined when it is not one. */
function ipv6Bytes(address: string): number[] | undefined {
  let text = address.toLowerCase()
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (tail) text = text.slice(0, tail.index) + [(+tail[1]! << 8) | +tail[2]!, (+tail[3]! << 8) | +tail[4]!].map((n) => n.toString(16)).join(':')
  const halves = text.split('::')
  if (halves.length > 2) return undefined
  const part = (h: string) => (h ? h.split(':') : [])
  const head = part(halves[0]!)
  const rest = halves.length === 2 ? part(halves[1]!) : []
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0
  const groups = [...head, ...Array<string>(Math.max(fill, 0)).fill('0'), ...rest]
  if (groups.length !== 8) return undefined
  return groups.flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255])
}

/** Whether `address` is loopback, private, link-local, unique-local or unspecified (IPv4, IPv6 or IPv4-mapped); an address that cannot be read counts as internal. */
function isInternalAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 0) return true
  const v4 = (a: number, b: number) =>
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  if (kind === 4) {
    const [a, b] = address.split('.').map(Number)
    return v4(a!, b!)
  }
  const bytes = ipv6Bytes(address)
  if (!bytes) return true
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 255 && bytes[11] === 255) return v4(bytes[12]!, bytes[13]!)
  if (bytes.slice(0, 15).every((b) => b === 0) && bytes[15]! <= 1) return true // :: and ::1
  return (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) || (bytes[0]! & 0xfe) === 0xfc
}

/** Throws `internal address` unless `url` is http(s) and its host resolves only to public addresses (or is listed in `internalHosts`). */
async function refuseInternal(url: URL, options: CitationOptions): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('internal address')
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const allowed = new Set((options.internalHosts ?? []).map((h) => h.toLowerCase().replace(/^\[|\]$/g, '')))
  if (allowed.has(host)) return
  const addresses = await (options.resolve ?? resolveAll)(host)
  if (!addresses.length) throw new Error('no address')
  if (addresses.some((a) => isInternalAddress(a)) && !addresses.every((a) => allowed.has(a.toLowerCase()))) throw new Error('internal address')
}

/** The page is HTML when its media type (type/subtype, lower-cased, read by node:util's MIMEType) is text/html or application/xhtml+xml, or when there is none or the parser refuses it (what the release before did for every page). */
function isHtml(contentType: string | null): boolean {
  if (contentType === null) return true
  let essence: string
  try {
    essence = new MIMEType(contentType).essence
  } catch {
    return true
  }
  return essence === 'text/html' || essence === 'application/xhtml+xml'
}

/** Follows redirects itself (at most 10), checking every URL before the request. */
async function fetchText(
  start: string,
  criteria: CitationCriteria,
  options: CitationOptions,
): Promise<{ status: number; text: string; contentHash: string; html: boolean }> {
  const signal = AbortSignal.timeout(criteria.fetchTimeoutMs)
  let url = new URL(start)
  let response: Response
  for (let hops = 0; ; hops++) {
    await refuseInternal(url, options)
    response = await fetch(url, { redirect: 'manual', signal, headers: { 'user-agent': USER_AGENT_V2 } })
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) break
    await response.body?.cancel().catch(() => undefined)
    if (hops >= MAX_REDIRECTS) throw new Error('too many redirects')
    url = new URL(location, url)
  }
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (reader && size < criteria.maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  await reader?.cancel().catch(() => undefined)
  const bytes = Buffer.concat(chunks).subarray(0, criteria.maxBytes)
  return {
    status: response.status,
    text: bytes.toString('utf8'),
    html: isHtml(response.headers.get('content-type')),
    contentHash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  }
}

export function citationCheck(artifacts: Artifacts, options: CitationOptions = {}): VerifierPort {
  const producer = { type: 'verifier' as const, ref: 'research.citation-check' }
  return {
    ref: 'research.citation-check',
    version: '8',
    capabilities: ['research.citation-check'],
    accepts: ['file'],
    async criteria({ name }) {
      if (!KNOWN_CRITERIA.includes(name)) throw new Error(`unknown criteria ${name} for research.citation-check; known: ${KNOWN_CRITERIA.join(', ')}`)
      return (await artifacts.put({ ...CITATION_CRITERIA_KIND, content: { name, ...V2_CRITERIA }, classification: 'public', producer })).id
    },
    async verify(request): Promise<VerifyResult> {
      const criteriaRead = artifacts.get(request.criteria)
      const criteria = criteriaRead.state === 'stored' ? citationCriteriaSchema.parse(criteriaRead.envelope.content) : undefined
      if (!criteria)
        return { verdict: 'error', reason: 'the pinned criteria are not stored', subject: request.subject, criteria: request.criteria, evidence: [] }
      const loose = criteria.minWordMatch
      // A version this verifier no longer knows (citations-v1 was removed) is never judged by another version's rule.
      if (!KNOWN_CRITERIA.includes(criteria.name) || loose === undefined)
        return {
          verdict: 'error',
          reason: `unknown criteria ${criteria.name} for research.citation-check; known: ${KNOWN_CRITERIA.join(', ')}`,
          subject: request.subject,
          criteria: request.criteria,
          evidence: [],
        }
      const problems: string[] = []
      const results: CheckResult[] = []
      const isV5 = criteria.name === 'citations-v5'
      const isV4 = criteria.name === 'citations-v4' || isV5
      let parsed: z.infer<typeof sourcesSchemaV4> | undefined
      try {
        const raw = JSON.parse(Buffer.from(await artifacts.readBytes(request.subject)).toString('utf8')) as unknown
        const checked = (isV4 ? sourcesSchemaV4 : sourcesSchema).safeParse(raw)
        if (checked.success) parsed = checked.data
        else problems.push(describeIssues(checked.error, ''))
      } catch (error) {
        problems.push(`not JSON: ${(error as Error).message}`)
      }
      if (parsed && isV4) {
        if (parsed.answered === undefined) problems.push('missing "answered" (must be "full")')
        else if (parsed.answered !== 'full') problems.push(`"answered" is "${parsed.answered}", not "full"`)
      }
      if (parsed) {
        if (parsed.sources.length < criteria.minSources) problems.push(`${parsed.sources.length} source(s); at least ${criteria.minSources} required`)
        for (const source of parsed.sources)
          if (normalize(source.quote).length < criteria.minQuoteChars)
            problems.push(`source ${source.id}: the quote is shorter than ${criteria.minQuoteChars} characters`)
      }
      const reportId = request.inputs?.report
      if (parsed && reportId) {
        const read = await artifacts.readBytes(reportId).then(
          (b) => Buffer.from(b).toString('utf8'),
          (error: Error) => {
            problems.push(`the report cannot be read: ${error.message}`)
            return undefined
          },
        )
        if (read !== undefined) problems.push(...completeness(read, parsed.sources, criteria.name === 'citations-v3' || isV4))
      }
      if (parsed && !problems.length) {
        for (const source of parsed.sources) {
          try {
            const page = await fetchText(source.url, criteria, options)
            const readable = page.status < 400
            const near = readable ? looseMatch(normalize(page.text, page.html), normalize(source.quote, page.html), loose) : { ratio: 0, passage: '' }
            results.push({
              id: source.id,
              url: source.url,
              status: page.status,
              found: readable && near.ratio >= loose,
              contentHash: page.contentHash,
              readable,
              ...(readable ? { wordRatio: near.ratio, passage: near.passage } : {}),
            })
          } catch (error) {
            results.push({ id: source.id, url: source.url, status: null, found: false, error: `fetch failed: ${(error as Error).message}`, readable: false })
          }
        }
      }
      const minConfirmedRatio = criteria.minConfirmedRatio ?? 1
      // The readable sources only.
      const counted = results.filter((r) => r.readable)
      const confirmed = counted.filter((r) => r.found).length
      const confirmedRatio = counted.length ? confirmed / counted.length : undefined
      const evidence = (
        await artifacts.put({
          ...CITATION_CHECK_KIND,
          content: { problems, minConfirmedRatio, minWordMatch: loose, confirmedRatio, results },
          inputs: [request.subject, request.criteria, ...Object.values(request.inputs ?? {})],
          classification: 'local-private',
          producer,
        })
      ).id
      const result = (verdict: VerifyResult['verdict'], reason: string): VerifyResult => ({
        verdict,
        reason,
        subject: request.subject,
        criteria: request.criteria,
        evidence: [evidence],
      })
      if (problems.length) return result('fail', `the sources file is not acceptable: ${problems.join('; ')}`)
      const percent = (r: CheckResult) => `${Math.round((r.wordRatio ?? 0) * 100)}%`
      const unreadable = results.filter((r) => !r.readable).map((r) => `${r.id} (${r.error ?? `HTTP ${r.status}`})`)
      const wrong = counted.filter((r) => !r.found).map((r) => `${r.id} (HTTP ${r.status}, ${percent(r)} of the quote's words, needs ${loose * 100}%)`)
      const note = [wrong.length ? `not confirmed: ${wrong.join(', ')}` : '', unreadable.length ? `unreadable, not counted: ${unreadable.join(', ')}` : '']
        .filter(Boolean)
        .join('; ')
      const tally = `${confirmed} of ${counted.length} readable confirmed (needs ${minConfirmedRatio})`
      if (isV5) {
        const empty = counted.filter((r) => (r.wordRatio ?? 0) === 0)
        if (empty.length)
          return result('fail', `a readable source holds none of its quote's words: ${empty.map((r) => `${r.id} (HTTP ${r.status}, 0%)`).join(', ')}; ${tally}`)
      }
      if (confirmedRatio === undefined) return result('inconclusive', `no source could be read: ${unreadable.join(', ')}`)
      if (confirmedRatio < minConfirmedRatio) return result('inconclusive', `${tally}; ${note}`)
      return result('pass', note ? `${tally}; ${note}` : `all ${counted.length} quote(s) found at their URLs`)
    },
  }
}
