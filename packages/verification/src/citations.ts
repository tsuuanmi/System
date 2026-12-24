import { createHash } from 'node:crypto'
import dns from 'node:dns/promises'
import { once } from 'node:events'
import { Agent, request } from 'undici'
import { BlockList, isIP } from 'node:net'
import { MIMEType } from 'node:util'
import { Worker } from 'node:worker_threads'
import { convert } from 'html-to-text'
import { pdfText } from './pdf-text.ts'

interface Quotation { passages: string[]; plainPassages?: string[]; address?: string }
/** `start` is its first line, `end` the line after its last one or after its `Source:` line. */
interface Written extends Quotation { runs: string[][]; start: number; end: number }

export function readQuotations(text: string): Quotation[] {
  return parseQuotations(text).map(({ runs: _runs, start: _start, end: _end, ...quotation }) => quotation)
}

function parseQuotations(text: string): Written[] {
  const lines = text.split(/\r?\n/).map(line => line.trimStart())
  const quotations: Written[] = []
  let runStart = 0
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.startsWith('>')) continue
    const start = i
    const passages: string[] = ['']
    const plainPassages: string[] = ['']
    const runs: string[][] = [[]]
    while (i < lines.length && lines[i]!.startsWith('>')) {
      const raw = lines[i++]!
      const line = raw.slice(1).trim()
      if (line) {
        runs.at(-1)!.push(raw)
        passages[passages.length - 1] = passages.at(-1) ? `${passages.at(-1)} ${line}` : line
        const plain = line.replace(/^(?:[0-9]+[.)]|[-*+]|#{1,6})\s+/, '')
        plainPassages[plainPassages.length - 1] += `${plainPassages.at(-1) ? ' ' : ''}${plain}`
      } else if (passages.at(-1)) { passages.push(''); plainPassages.push(''); runs.push([]) }
    }
    if (passages.length > 1 && !passages.at(-1)) { passages.pop(); plainPassages.pop(); runs.pop() }
    for (let p = 0; p < plainPassages.length; p++)
      plainPassages[p] = plainPassages[p]!.replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    let source = i
    if (lines[source]?.trim() === '') source++
    const line = lines[source]
    let address = line?.startsWith('Source:') ? line.match(/https?:\/\/[^\s<>\[\]"]+/)?.[0] : undefined
    while (address) {
      const trimmed = address.replace(/[.,;:!?]+$/, '')
      if (trimmed !== address) { address = trimmed; continue }
      if (address.endsWith(')') && (address.match(/\)/g)?.length ?? 0) > (address.match(/\(/g)?.length ?? 0)) {
        address = address.slice(0, -1)
        continue
      }
      break
    }
    quotations.push({ passages, runs, start, end: line?.startsWith('Source:') ? source + 1 : i, ...(plainPassages.some((plain, i) => plain !== passages[i]) ? { plainPassages } : {}), ...(address ? { address } : {}) })
    if (address) for (const quotation of quotations.slice(runStart)) quotation.address = address
    if (!lines[source]?.startsWith('>')) runStart = quotations.length
    i--
  }
  return quotations
}

const blocked = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, prefix, 'ipv4')
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
// Documentation, transition and special-purpose ranges are not public destinations.
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  blocked.addSubnet(address, prefix, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !blocked.check(address, 'ipv4')
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
}

/** `pdf` marks a text made from a PDF: it can lack words that the page shows, so it proves only what it holds. */
export type Page = { body: string; text: string; pdf?: true } | { reason: string }
export type ResolveAddress = (hostname: string, signal: AbortSignal) => Promise<string>
export async function publicAddress(hostname: string, signal: AbortSignal): Promise<string> {
  const host = hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host }] : await abortable(dns.lookup(host, { all: true }), signal)
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('not public')
  return addresses[0]!.address
}

async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let stop: () => void = () => {}
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
    })])
  } finally { signal.removeEventListener('abort', stop) }
}

const pageSizeLimit = 8 * 1024 * 1024
/** For the download with its redirects, and again in full for the conversion in a thread. */
const pageTimeLimit = 20_000
const inlineTags = 'a article aside blockquote div footer form h1 h2 h3 h4 h5 h6 header hr img main nav ol p pre section table ul wbr'.split(' ')
export function pageText(body: string): string {
  return convert(body, {
    wordwrap: false,
    selectors: [...inlineTags.map(selector => ({ selector, format: 'inline' })),
      { selector: 'annotation', format: 'skip' }, { selector: 'annotation-xml', format: 'skip' }],
    limits: { maxInputLength: pageSizeLimit },
  }).replace(/\s+/g, ' ').trim()
}
/** The parser never pauses. A page up to this length holds the Host for up to half a second on a loaded machine. */
const shortPage = 64 * 1024
/** Room for the hungriest pages of 8 MiB tried: a heap that runs out can end the Host ([measured](../README.md#citation-workers)). */
const threadHeapMb = 1024
/**
 * The page text; that of a longer page is made in a thread that ends with the Attempt or after 20 seconds of its own, as
 * the parser takes time that is quadratic in the nesting. Undefined when the page needs more time, stack or memory than it has.
 */
async function boundedPageText(body: string, attempt: AbortSignal): Promise<string | undefined> {
  let thread: Worker | undefined
  try {
    if (body.length <= shortPage) return pageText(body)
    const signal = AbortSignal.any([attempt, AbortSignal.timeout(pageTimeLimit)])
    thread = new Worker(new URL('./page-text.ts', import.meta.url), { workerData: body, resourceLimits: { stackSizeMb: 4, maxOldGenerationSizeMb: threadHeapMb } })
    // An error after the signal has no other listener, and would end the Host.
    thread.on('error', () => {})
    const [text] = await once(thread, 'message', { signal })
    return text
  } catch (error) {
    if ((error as Error).name === 'AbortError' || error instanceof RangeError || (error as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY') return undefined
    throw error
  } finally { await thread?.terminate() }
}
function charsetOf(type: string): string {
  try { return new MIMEType(type).params.get('charset') ?? '' } catch { return '' }
}
/** The labels the `meta` elements of the HTML declare, in order. */
function metaCharsets(html: string): string[] {
  const labels: string[] = []
  convert(html, {
    baseElements: { selectors: ['meta'], returnDomByDefault: false },
    selectors: [{ selector: 'meta', format: 'charset' }],
    formatters: { charset: ({ attribs }) => {
      labels.push(attribs.charset ?? (attribs['http-equiv']?.toLowerCase() === 'content-type' ? charsetOf(attribs.content ?? '') : ''))
    } },
  })
  return labels
}
function decoderFor(labels: string[]): TextDecoder | undefined {
  for (const label of labels) try { return new TextDecoder(label, { ignoreBOM: true }) } catch { /* A label nobody knows. */ }
  return undefined
}
function decodePage(bytes: Buffer, contentType: string, html: boolean): string {
  // A declaration can only help: it is not asked about a page that reads as UTF-8.
  const utf8 = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  // A U+FFFD that is in the bytes is no error.
  let balance = bytes.toString('latin1').split('\xef\xbf\xbd').length - 1
  for (const [character] of utf8.matchAll(/[^\x00-\x7f]/g)) balance += character === '\ufffd' ? -1 : 1
  if (balance >= 0) return utf8
  let decoder = decoderFor([charsetOf(contentType)])
  if (!decoder && html) {
    decoder = decoderFor(metaCharsets(bytes.subarray(0, 1024).toString('latin1')))
    // Bytes that spell out a `meta` element are not UTF-16.
    if (decoder?.encoding.startsWith('utf-16')) return utf8
  }
  return decoder ? decoder.decode(bytes) : utf8
}
function normalize(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[\s`*|[\]]/g, '')
}

/** The forms a passage matches in, normalised. */
function formsOf({ passages, plainPassages }: Quotation, i: number): string[] {
  return [passages[i], plainPassages?.[i]].flatMap(form => form === undefined ? [] : normalize(form) || [])
}

/** Where a word ends: after a space or a dash, which stays with the word before it. */
const wordEnd = /(?<=\s)|(?<=[‒-―]|--)(?![\s‒-―-])/
const wordKey = (word: string) => word.replace(/[^\p{L}\p{M}\p{N}]+/gu, '').toLowerCase()
const excerpt = (words: string) => words.replace(/\s+/g, ' ').trim().slice(0, 200)

/**
 * For each passage, the words of the page nearest to it, in quotation marks, or '' when no place has at least 70% of
 * its words in order. When the line cuts the passage as `written`, and its words from the cut on are not those of the
 * page, a note says so. Marks and case do not count. The bound: the page is split once, each passage walks its words a
 * fixed number of times at a constant cost a word, and only 3n page words around the best window are aligned with the
 * first n <= 200 words of the passage.
 */
function nearestPassages(text: string, passages: { plain: string; written: string }[]): string[] {
  const ids = new Map<string, number>()
  const wanted = passages.map(({ plain }) => plain.split(wordEnd).map(wordKey).filter(Boolean).map(key => {
    if (!ids.has(key)) ids.set(key, ids.size + 1)
    return ids.get(key)!
  }))
  const words = text.split(wordEnd)
  // 0 is a word of no passage, -1 only marks.
  const page = new Int32Array(words.length)
  for (let i = 0; i < words.length; i++) {
    const key = wordKey(words[i]!)
    page[i] = key ? ids.get(key) ?? 0 : -1
  }
  return wanted.map((whole, p) => {
    const passage = whole.slice(0, 200)
    const n = passage.length
    // The window of n page words that shares most words with the passage, in any order.
    const left = new Int32Array(ids.size + 1)
    for (const id of passage) left[id]!++
    let shared = 0
    let most = 0
    let from = 0
    for (let i = 0; i < page.length; i++) {
      const id = page[i]!
      if (id > 0 && left[id]!-- > 0) shared++
      const gone = i < n ? 0 : page[i - n]!
      if (gone > 0 && ++left[gone]! > 0) shared--
      if (shared > most) { most = shared; from = i - n + 1 }
    }
    if (!most) return ''
    // The most words in order around it. A cell is the count, then where the passage would
    // start on the page, so the larger cell has more words, or as many from a later start. 0 is no word yet.
    const unit = 10_000
    const base = Math.max(0, from - n)
    const row = new Array<number>(n + 1).fill(0)
    let best = 0
    let start = 0
    let end = 0
    for (let j = 0; j < 3 * n && base + j < page.length; j++) {
      let diagonal = 0
      for (let i = 1; i <= n; i++) {
        const above = row[i]!
        let cell = Math.max(above, row[i - 1]!)
        if (page[base + j] === passage[i - 1]) {
          const matched = unit + (diagonal || j - i + 1 + n)
          cell = Math.max(cell, matched)
          const count = Math.floor(matched / unit)
          if (count > best) { best = count; start = base + matched % unit - n; end = base + j + n - i + 1 }
        }
        row[i] = cell
        diagonal = above
      }
    }
    if (best * 10 < 7 * n) return ''
    // Without a quotation mark, a control or a format character, the words cannot end or disguise the quoted part of their line.
    const near = excerpt(words.slice(Math.max(0, start), end).map(word => word.slice(0, 200)).join('').replace(/"/g, "'").replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' '))
    const { written } = passages[p]!
    if (written.replace(/\s+/g, ' ').length <= 200) return `"${near}"`
    // The words of the passage shown in full, without the link addresses, of which the last can be cut.
    let shown = 0
    for (const word of excerpt(written).replace(/\]\((?:[^()]|\([^()]*\)?)*(?:\)|$)/g, '').split(wordEnd))
      if (whole[shown] && ids.get(wordKey(word)) === whole[shown]) shown++
    // From the place's end, the page is walked back to the cut and on to the end of the passage.
    const same = (k: number, at: number, step: 1 | -1) => {
      for (; k >= shown && k < whole.length; k += step, at += step) {
        while (page[at] === -1) at += step
        if (page[at] !== whole[k]) return false
      }
      return true
    }
    const goesOn = same(n - 1, end - 1, -1) && same(n, end, 1)
    return `"${near}"${goesOn ? '' : ' (the quotation goes on, and its further words differ from the page)'}`
  })
}

export async function openPage(address: string, attempt: AbortSignal, resolve: ResolveAddress = publicAddress): Promise<Page> {
  const timeout = AbortSignal.timeout(pageTimeLimit)
  const signal = AbortSignal.any([attempt, timeout])
  try {
    let url = new URL(address)
    for (let redirects = 0; ; redirects++) {
      signal.throwIfAborted()
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { reason: 'unsupported scheme' }
      if (url.username || url.password) return { reason: 'credentials in address' }
      const pinned = await abortable(resolve(url.hostname, signal), signal)
      const family = isIP(pinned)
      if (!family) return { reason: 'invalid address' }
      // The URL (including TLS server name and Host) stays intact; DNS cannot change the destination.
      const agent = new Agent({ connect: { lookup: (_host, options, callback) => {
        if (options.all) callback(null, [{ address: pinned, family }])
        else callback(null, pinned, family)
      } } })
      try {
        const response = await request(url, { dispatcher: agent, method: 'GET', signal,
          headers: { 'user-agent': 'System-citations/1', 'accept-encoding': 'identity' } })
        response.body.on('error', () => {})
        if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
          response.body.destroy()
          if (redirects >= 5) return { reason: 'too many redirects' }
          const location = response.headers.location
          if (typeof location !== 'string') return { reason: 'redirect without address' }
          url = new URL(location, url)
          continue
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          response.body.destroy()
          return { reason: `HTTP ${response.statusCode}` }
        }
        // A repeated header arrives as one value, its values joined by commas; the first governs.
        const contentType = String(response.headers['content-type'] ?? '').match(/^(?:"(?:\\.|[^"\\])*"?|[^,"])*/)![0]
        const type = contentType.split(';')[0]!.trim().toLowerCase()
        const pdf = type === 'application/pdf'
        if (!(pdf || type.startsWith('text/') || type === 'application/json' || /^application\/[\w.+-]+\+json$/.test(type))) {
          response.body.destroy()
          return { reason: 'not text' }
        }
        const encoding = response.headers['content-encoding']
        if (encoding && encoding !== 'identity') { response.body.destroy(); return { reason: 'encoded body' } }
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of response.body) {
          size += chunk.length
          if (size > pageSizeLimit) { response.body.destroy(); return { reason: 'page too large' } }
          chunks.push(Buffer.from(chunk))
        }
        if (pdf) {
          const read = await pdfText(Buffer.concat(chunks), { signal: AbortSignal.any([attempt, AbortSignal.timeout(pageTimeLimit)]), characters: pageSizeLimit })
          attempt.throwIfAborted()
          return 'text' in read ? { body: '', text: read.text, pdf } : read
        }
        const body = decodePage(Buffer.concat(chunks), contentType, type === 'text/html')
        const text = type === 'text/html' ? await boundedPageText(body, attempt) : body.replace(/\s+/g, ' ').trim()
        attempt.throwIfAborted()
        if (text === undefined) return { reason: 'page too complex' }
        // The length is tested first: a pattern never runs on a long string.
        if (type === 'text/html' && text.length <= 300 && (
          /^(?:Checking your browser before accessing|Request unsuccessful\.\s*Incapsula incident ID:)/i.test(text) ||
          (!text && body.length <= 1000 && /<script\b[^>]*\ssrc\s*=\s*["']\/_Incapsula_Resource\?/i.test(body.replace(/<!--[\s\S]*?(?:-->|$)/g, '')))
        )) return { reason: 'browser check' }
        return { body, text }
      } finally { await agent.destroy() }
    }
  } catch (error) {
    return { reason: attempt.aborted ? 'cancelled' : timeout.aborted ? 'timed out'
      : error instanceof Error && error.message === 'not public' ? 'not public' : 'request failed' }
  }
}

/**
 * One run has one page map; no page or failure survives into the next Attempt. `earlier` are texts of the same Work
 * with their checks: when those found all that is missing now, the block says so.
 */
export async function checkCitations(input: { step: string; text: string }, signal: AbortSignal, resolve?: ResolveAddress, earlier: { text: string }[] = []) {
  const quotations = readQuotations(input.text)
  // Of a page, the passages it does not hold, each with the nearest words there; its text is not kept.
  const pages = new Map<string, { reason: string } | ReturnType<typeof compare>>()
  let searches = 40
  const compare = (address: string, page: Exclude<Page, { reason: string }>) => {
    const text = normalize(page.text)
    const body = normalize(page.body)
    const absent = new Map<Quotation, Map<number, string>>()
    const searched: { quotation: Quotation; i: number }[] = []
    for (const quotation of quotations.slice(0, 40)) if (quotation.address === address) {
      const missed = new Map<number, string>()
      absent.set(quotation, missed)
      quotation.passages.forEach((_, i) => {
        if (formsOf(quotation, i).some(want => text.includes(want) || body.includes(want))) return
        missed.set(i, '')
        if (searches > 0 && !page.pdf) { searches--; searched.push({ quotation, i }) }
      })
    }
    if (searched.length) nearestPassages(page.text, searched.map(({ quotation, i }) => ({ plain: (quotation.plainPassages ?? quotation.passages)[i]!, written: quotation.passages[i]! })))
      .forEach((words, k) => absent.get(searched[k]!.quotation)!.set(searched[k]!.i, words))
    return { absent, pdf: page.pdf }
  }
  const counts = { found: 0, notFound: 0, notOpened: 0, withoutSource: 0 }
  const details: string[] = []
  const foundEarlier = foundPassages(checkedSources(earlier))
  let missing = 0
  let known = 0
  const miss = (quotation: Quotation, i: number) => {
    missing++
    if (foundEarlier(quotation, i)) known++
  }
  let first: string | undefined
  let number = 0
  for (const [index, quotation] of quotations.entries()) {
    signal.throwIfAborted()
    const { passages, address } = quotation
    const start = number + 1
    number += passages.length
    if (!address) { counts.withoutSource++; continue }
    let page: { reason: string } | ReturnType<typeof compare>
    if (index >= 40) page = { reason: 'quotation limit' }
    else if (pages.has(address)) page = pages.get(address)!
    else if (pages.size >= 20) page = { reason: 'address limit' }
    else {
      const opened = await openPage(address, signal, resolve)
      page = 'reason' in opened ? opened : compare(address, opened)
      pages.set(address, page)
    }
    signal.throwIfAborted()
    if ('reason' in page) {
      counts.notOpened++
      passages.forEach((_, i) => miss(quotation, i))
      details.push(`- not opened: ${address} (${page.reason})`)
    } else {
      const absences = page.absent.get(quotation)!
      for (const [i, passage] of passages.entries()) {
        const label = `[${input.step}:${start + i}]`
        const nearest = absences.get(i)
        if (nearest === undefined) details.push(`- found: ${label} "${excerpt(passage).slice(0, 80)}"`)
        else if (page.pdf) miss(quotation, i)
        else {
          miss(quotation, i)
          const absent = `${label} "${excerpt(passage)}" at ${address}`
          first ??= absent
          details.push(`- not found: ${absent}${nearest && `; nearest on the page: ${nearest}`}`)
        }
      }
      if (absences.size && page.pdf) {
        counts.notOpened++
        details.push(`- not opened: ${address} (words not in the text of the PDF)`)
      } else if (absences.size) counts.notFound++
      else counts.found++
    }
  }
  const verdict = counts.notFound ? 'fail' : quotations.length && counts.found === quotations.length ? 'pass' : 'no verdict'
  const summary = `${quotations.length} quotations: ${counts.found} found, ${counts.notFound} not found, ${counts.notOpened} not opened, ${counts.withoutSource} without a source.`
  const hash = createHash('sha256').update(input.text).digest('hex')
  const block = [`Citation check (citations, version 5) of step ${input.step}, sha256 ${hash}: ${verdict}`, summary, ...details,
    ...(missing && missing === known ? ['The passages not found or not opened here were found by an earlier citation check of this Work.'] : []),
    "This check shows the words are on the page, not that the report's claim follows from them."].join('\n')
  return { verdict, text: `${input.text}\n\n---\n${block}`, reason: first ? `${summary} First not found: ${first}` : undefined }
}

const blockHeader = /^Citation check \(citations, version \d+\) of step (\S+), sha256 [0-9a-f]+: /
const marker = '\n\n---\nCitation check ('
const labelPattern = /\[([^\s\[\]:]+):([0-9]+)\]/g

/** The text the check appended its block to, and the labels that block lists as found: the last block counts. */
function checkedText(text: string): { checked: string; found: Map<string, Set<number>> } {
  const at = text.lastIndexOf(marker)
  const found = new Map<string, Set<number>>()
  let step: string | undefined
  for (const line of text.slice(at < 0 ? text.length : at).split(/\r?\n/)) {
    const header = line.match(blockHeader)
    if (header) { step = header[1]!; found.set(step, new Set()); continue }
    const listed = line.match(/^- found: \[([^\s\[\]:]+):([0-9]+)\]/)
    if (step !== undefined && listed?.[1] === step) found.get(step)!.add(Number(listed[2]))
  }
  return { checked: at < 0 ? text : text.slice(0, at), found }
}

const beforeLastDot = (name: string) => name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : undefined

/**
 * The checked text a label's name means: the one of that name, or else the only one whose name is the same before its
 * last dot, or is the label's name before its own last dot.
 */
function meant<T>(sources: Map<string, T>, name: string): T | undefined {
  if (sources.has(name)) return sources.get(name)
  const stem = beforeLastDot(name)
  const fits = [...sources.keys()].filter(step => {
    const own = beforeLastDot(step)
    return own !== undefined && (own === name || own === stem)
  })
  return fits.length === 1 ? sources.get(fits[0]!) : undefined
}

const listItem = /^\s*(?:[-*+]|[0-9]+[.)])\s+/
/** A heading, a table row, a quotation or its source, a code fence, or a rule or heading's underline. */
const notAStatement = /^\s*(?:#{1,6}\s|\||>|Source:|```|~~~|([-=*_])(?:\s*\1){2,}\s*$)/

interface Passage { lines: string[]; address: string; forms: string[] }

/** By step, the passages its last check lists as found, by number. */
function checkedSources(checkedTexts: { text: string }[]): Map<string, Map<number, Passage>> {
  const sources = new Map<string, Map<number, Passage>>()
  for (const { text } of checkedTexts) {
    const { checked, found } = checkedText(text)
    const passages = parseQuotations(checked).flatMap(quotation =>
      quotation.runs.map((lines, i) => quotation.address ? { lines, address: quotation.address, forms: formsOf(quotation, i) } : undefined))
    for (const [step, numbers] of found) sources.set(step, new Map([...numbers].flatMap(number => {
      const passage = passages[number - 1]
      return passage ? [[number, passage] as const] : []
    })))
  }
  return sources
}

/** Finds the passage with the words and the address of one that a check found. */
function foundPassages(sources: Map<string, Map<number, Passage>>): (quotation: Quotation, i: number) => Passage | undefined {
  const byWords = new Map<string, Passage>()
  for (const source of sources.values()) for (const passage of source.values())
    for (const form of passage.forms) byWords.set(`${passage.address} ${form}`, passage)
  return (quotation, i) => formsOf(quotation, i).map(form => byWords.get(`${quotation.address} ${form}`)).find(Boolean)
}

const ownWords = 'a quotation no citation check found'

/**
 * The lines, with `>` first on two more that belong to a quotation: one that opens in a list item, unless it is a
 * statement over a label line, and one without `>` that continues the paragraph of the quotation line above, down to
 * a `Source:` line directly under it or after one blank line. Every other line without `>` is prose.
 */
function withAllQuotationLines(lines: string[]): string[] {
  const isSource = (line = '') => line.trimStart().startsWith('Source:')
  const isLabelled = (line: string) => line.search(labelPattern) >= 0
  const out = [...lines]
  const reachesSource: boolean[] = []
  // From the last line up, so that each line knows what is below it without a scan.
  let overLabels = false
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line.trim()) { reachesSource[i] = isSource(lines[i + 1]); continue }
    const labelled = isLabelled(line)
    const opened = line.replace(/^\s*(?:(?:[-*+]|[0-9]+[.)])\s+)+(?=>\s*\S)/, '')
    if (labelled || !overLabels) out[i] = opened
    overLabels = labelled && opened.trimStart().startsWith('>')
    reachesSource[i] = isSource(line) || !!reachesSource[i + 1] && !labelled && !listItem.test(line) && !notAStatement.test(line)
  }
  let continues = false
  return out.map((line, i) => {
    if (continues && reachesSource[i] && line.trim() && !isSource(line)) return `> ${line}`
    const words = line.match(/^\s*>[\s>]*(.*)/)?.[1]
    continues = !!words && !notAStatement.test(words) && !isLabelled(line)
    return line
  })
}

/**
 * Replaces the quotations of the text by the passages their labels name, with their addresses. What
 * stands beside a label on its line is dropped. The words of a quotation line without a label are the text's own: they
 * count as a wrong label, unless a check found them at their address. When none of the labels is of a passage listed as
 * found, the lines of the statement above give way to a line that names them; where what is above is no statement or
 * ends in a colon, it stays and the line stands in place of the labels.
 */
export function writeQuotations(input: { text: string }, checkedTexts: { text: string }[]): { text: string } | { reason: string } {
  const sources = checkedSources(checkedTexts)
  const foundAs = foundPassages(sources)
  const lines = withAllQuotationLines(input.text.split(/\r?\n/))
  const empty = (line: string) => line.trimStart().startsWith('>') && !line.trimStart().slice(1).trim()
  /** What the lines of a quotation name, in order: each label, and each passage in words of the text's own. */
  const itemsOf = ({ start, end, address }: Written) => {
    const items: { name: string; passage?: Passage }[] = []
    let words: string[] = []
    const close = () => {
      if (words.length) items.push({ name: ownWords, passage: foundAs({ ...parseQuotations(words.join('\n'))[0]!, address }, 0) })
      words = []
    }
    for (const line of lines.slice(start, end).filter(line => line.trimStart().startsWith('>'))) {
      const labels = [...line.matchAll(labelPattern)] as unknown as [string, string, string][]
      if (!labels.length && !empty(line)) { words.push(line); continue }
      close()
      for (const [name, step, n] of labels) items.push({ name, passage: meant(sources, step)?.get(Number(n)) })
    }
    close()
    return items
  }
  const quotations = new Map(parseQuotations(lines.join('\n')).map(quotation => [quotation.start, quotation]))
  const out: string[] = []
  let kept = 0
  const leftOut = new Set<string>()
  // A line that stands for a statement is not part of a later one.
  let floor = 0
  const paragraph = (...block: string[]) => {
    if (out.length && out.at(-1) !== '') out.push('')
    out.push(...block)
  }
  const leaveOut = (names: string[]) => {
    const own = names.every(name => name === ownWords)
    const named = [...new Set(names)].join(', ')
    let end = out.length
    while (end > floor && (!out[end - 1]!.trim() || empty(out[end - 1]!))) end--
    let start = end
    while (start > floor && out[start - 1]!.trim() && !notAStatement.test(out[start - 1]!)) start--
    if (start === end || /:[*_]*\s*$/.test(out[end - 1]!)) paragraph(own ? `Left out: ${ownWords}.` : `Left out: a passage, as no citation check lists it as found (${named}).`)
    else {
      const prefix = out[start]!.match(listItem)?.[0] ?? out[start]!.match(/^\s*/)![0]
      out.splice(start, Infinity, `${prefix}Left out: a statement, as ${own ? `it rests on ${ownWords}` : `no citation check lists its passage as found (${named})`}.`)
    }
    floor = out.length
  }
  for (let i = 0; i < lines.length;) {
    // The quotations from here on that only blank lines part, each a group; one of empty quotation lines names nothing.
    const groups: ReturnType<typeof itemsOf>[] = []
    let end = i
    let k = i
    while (k < lines.length) {
      const quotation = quotations.get(k)
      if (!quotation && (k === i || lines[k]!.trim())) break
      const items = quotation ? itemsOf(quotation) : []
      k = quotation?.end ?? k + 1
      if (items.length) { groups.push(items); end = k }
    }
    if (!groups.length) {
      if (floor && out.length === floor && lines[i]!.trim() && !listItem.test(lines[i]!)) out.push('') // Else it renders as part of the "Left out" line.
      // All that was scanned goes at once: to scan it again from each of its lines takes quadratic time.
      do out.push(lines[i++]!); while (i < k)
      continue
    }
    i = end
    const all = groups.flat()
    for (const { name, passage } of all) if (!passage) leftOut.add(name)
    if (!all.some(({ passage }) => passage)) leaveOut(all.map(({ name }) => name))
    for (const items of groups) {
      const passages = items.flatMap(({ passage }) => passage ?? [])
      if (!passages.length) continue
      let quotation: { lines: string[]; address: string } | undefined
      const write = () => { if (quotation) paragraph(...quotation.lines, '', `Source: ${quotation.address}`) }
      for (const passage of passages) {
        kept++
        if (quotation?.address === passage.address) quotation.lines.push('>', ...passage.lines)
        else {
          write()
          quotation = { lines: [...passage.lines], address: passage.address }
        }
      }
      write()
    }
  }
  // A text that keeps none of the passages the checks found rests on nothing they checked: a preamble, or claims without evidence.
  const found = [...sources.values()].reduce((sum, source) => sum + source.size, 0)
  if (kept === 0 && found > 0) {
    const named = leftOut.size ? `; left out as not listed as found: ${[...leftOut].join(', ')}` : ''
    return { reason: `the text keeps no passage by its label, although the citation checks given to this step found ${found}${named}` }
  }
  return { text: out.join('\n') }
}
