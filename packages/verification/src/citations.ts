import { createHash } from 'node:crypto'
import dns from 'node:dns/promises'
import { once } from 'node:events'
import { Agent, request } from 'undici'
import { BlockList, isIP } from 'node:net'
import { MIMEType } from 'node:util'
import { Worker } from 'node:worker_threads'
import { compile, convert, type FormatCallback } from 'html-to-text'
import { pdfText } from './pdf-text.ts'

interface Quotation {
  passages: string[]
  plainPassages?: string[]
  address?: string
}
/** `start` is its first line, `end` the line after its last one or after its `Source:` line. */
interface Written extends Quotation {
  runs: string[][]
  start: number
  end: number
}

export function readQuotations(text: string): Quotation[] {
  return parseQuotations(text).map(({ runs: _runs, start: _start, end: _end, ...quotation }) => quotation)
}

/** Stands before each line in a code fence, so that nothing takes it for a quotation, its source or a statement. */
const code = '\0'
/** What opens a fence, also in a list item, and what closes one. */
const fence = /^\s*(?:(?:[-*+]|[0-9]+[.)])\s+)*(?:(`{3,})[^`]*|(~{3,}).*)$/
const fenceEnd = /^\s*(`{3,}|~{3,})\s*$/

const opensQuotation = /^\s*(?:(?:[-*+]|[0-9]+[.)])\s+)*>/
/**
 * Whether the lines from `start` up to `end` hold a quotation line, also in a list item, with a `Source:` address below
 * its paragraph, at most one blank line between. `research.show` reads it the same way (packages/research/src/results.ts).
 */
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
    if (opensQuotation.test(line)) quoted = true
    else if (blank) quoted = false
    blank = false
  }
  return false
}

/**
 * The lines of the text, those after the opening line of a code fence marked, its last one too. A fence that nothing
 * closes is none, and one that holds a quotation with its address is not marked. A fence around the whole text goes.
 */
function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/)
  // From the last line up: the next line that closes a fence of each mark and length, so that nothing is searched for in vain.
  const closing: Map<string, number>[] = []
  let next = new Map<string, number>()
  for (let i = lines.length - 1; i >= 0; i--) {
    closing[i] = next
    const mark = lines[i]!.match(fenceEnd)?.[1]
    // A fence is closed by a mark at least as long; one longer than 20 counts as 20.
    if (mark) {
      next = new Map(next)
      for (let n = Math.min(mark.length, 20); n >= 3; n--) next.set(mark[0]! + n, i)
    }
  }
  const first = lines.findIndex((line) => line.trim())
  const last = lines.findLastIndex((line) => line.trim())
  for (let i = 0; i < lines.length; i++) {
    const [, ticks, tildes] = lines[i]!.match(fence) ?? []
    const mark = ticks ?? tildes
    const end = mark && closing[i]!.get(mark[0]! + Math.min(mark.length, 20))
    if (!end) continue
    if (i === first && end === last) return linesOf(lines.slice(i + 1, end).join('\n'))
    if (holdsSourced(lines, i + 1, end)) i = end
    else
      while (i < end) {
        i++
        lines[i] = code + lines[i]
      }
  }
  return lines
}

const parseQuotations = (text: string) => quotationsOf(linesOf(text))

function quotationsOf(written: string[]): Written[] {
  const lines = written.map((line) => line.trimStart())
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
      } else if (passages.at(-1)) {
        passages.push('')
        plainPassages.push('')
        runs.push([])
      }
    }
    if (passages.length > 1 && !passages.at(-1)) {
      passages.pop()
      plainPassages.pop()
      runs.pop()
    }
    for (let p = 0; p < plainPassages.length; p++) plainPassages[p] = plainPassages[p]!.replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    let source = i
    if (lines[source]?.trim() === '') source++
    const line = lines[source]
    let address = line?.startsWith('Source:') ? line.match(/https?:\/\/[^\s<>\[\]"]+/)?.[0] : undefined
    while (address) {
      const trimmed = address.replace(/[.,;:!?]+$/, '')
      if (trimmed !== address) {
        address = trimmed
        continue
      }
      if (address.endsWith(')') && (address.match(/\)/g)?.length ?? 0) > (address.match(/\(/g)?.length ?? 0)) {
        address = address.slice(0, -1)
        continue
      }
      break
    }
    quotations.push({
      passages,
      runs,
      start,
      end: line?.startsWith('Source:') ? source + 1 : i,
      ...(plainPassages.some((plain, i) => plain !== passages[i]) ? { plainPassages } : {}),
      ...(address ? { address } : {}),
    })
    if (address) for (const quotation of quotations.slice(runStart)) quotation.address = address
    if (!lines[source]?.startsWith('>')) runStart = quotations.length
    i--
  }
  return quotations
}

const blocked = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(address, prefix, 'ipv4')
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
// Documentation, transition and special-purpose ranges are not public destinations.
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  blocked.addSubnet(address, prefix, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !blocked.check(address, 'ipv4')
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
}

/**
 * `partial` says why the text can lack words that the page shows, so that it proves only what it holds. `movedTo` is the
 * address a redirect led to, without its query, which can hold a token. `strings` are those of a JSON page that parses.
 * `outside` holds the texts of an HTML page that stand outside its page text. `border` parts them, and a title within `text`.
 */
export type Page = { body: string; text: string; outside?: string; strings?: string; partial?: string; movedTo?: string } | { reason: string }
export type ResolveAddress = (hostname: string) => Promise<string>
export async function publicAddress(hostname: string): Promise<string> {
  const host = hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('not public')
  return addresses[0]!.address
}

/** `promise`, or a rejection once `signal`, not aborted yet, aborts. */
async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop: () => void = () => {}
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        stop = () => reject(signal.reason)
        signal.addEventListener('abort', stop, { once: true })
      }),
    ])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const pageSizeLimit = 8 * 1024 * 1024
/** For the download with its redirects, and again in full for the conversion in a thread. */
const pageTimeLimit = 20_000
const blockTags = (
  'address article aside blockquote body br button caption center dd details dialog div dl dt fieldset figcaption figure footer ' +
  'form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main menu nav ol optgroup option p pre section select summary table tbody td textarea ' +
  'tfoot th thead tr ul'
).split(' ')
/**
 * Stands on a line of its own between two texts of a page. It is half of a surrogate pair: no text read from UTF-8 holds
 * one, so no passage is found across it.
 */
const border = '\ud800'
/** What is read of a node of the HTML parser. */
interface HtmlNode {
  type: string
  name?: string
  data?: string
  attribs?: Record<string, string>
  children?: HtmlNode[]
  next: HtmlNode | null
  parent: HtmlNode | null
}
/** `text` is the page text and `outside` the titles before the body and the descriptions; the rest tells whether the page shows its text itself. */
interface HtmlText {
  text: string
  outside: string
  /** The address the first `meta` refresh names, '' for none, and that of the first `base` element. */
  refresh?: string
  base?: string
  /** Whether a script runs that can make the text, and the first characters of the page outside `noscript`, `template` and titles. */
  script: boolean
  bare: string
}
/** The time of a refresh and the address behind it, as HTML reads them. */
const refreshContent = /^\s*[\d.]+(?:(?=[\s;,])\s*[;,]?\s*(?:url\s*=\s*)?([^]*))?$/i
/** Reads the nodes in the order of the page, without recursion, as they can nest deeper than the stack. `titles` are those to part from the text around them. */
function survey(first: HtmlNode | null) {
  let body: HtmlNode | undefined
  let titles: HtmlNode[] = []
  const outside: string[] = []
  const found: Pick<HtmlText, 'refresh' | 'base' | 'script' | 'bare'> = { script: false, bare: '' }
  // How many of these are around the node: a title in the first is no title of the page, and what is in the second does nothing.
  const around = { svg: 0, template: 0, noscript: 0 }
  const counted = (name?: string): name is keyof typeof around => name !== undefined && Object.hasOwn(around, name)
  const titleText = (title: HtmlNode) => title.children?.map(({ data }) => data ?? '').join('') ?? ''
  const enter = (node: HtmlNode): boolean => {
    const { type, name, attribs = {} } = node
    if (type === 'text') {
      const words = found.bare.length > 300 || around.template || around.noscript ? '' : node.data!.replace(/[\s\p{Cf}]+/gu, ' ').trim()
      if (words) found.bare += `${found.bare && ' '}${words.slice(0, 301)}`
      return false
    }
    if (type === 'script') {
      if (!around.svg && !around.template && !around.noscript && /^$|javascript|^module$/i.test(attribs.type?.trim() ?? '')) found.script = true
      return false
    }
    if (type !== 'tag') return false
    if (counted(name)) around[name]++
    if (name === 'body' && !body) {
      body = node
      outside.push(...titles.map(titleText))
      titles = []
    }
    if (around.svg || around.template) return true
    if (name === 'title') {
      titles.push(node)
      return false
    }
    if (name === 'base') found.base ??= attribs.href
    if (name === 'meta') {
      if (attribs.name?.trim().toLowerCase() === 'description') outside.push(attribs.content ?? '')
      const refresh = attribs['http-equiv']?.toLowerCase() === 'refresh' ? refreshContent.exec(attribs.content ?? '') : null
      if (refresh) found.refresh ??= (refresh[1] ?? '').replace(/^(["'])([^]*?)(?:\1[^]*|$)/, '$2').trim()
    }
    return true
  }
  for (let node = first; node; ) {
    if (enter(node) && node.children?.length) {
      node = node.children[0]!
      continue
    }
    for (;;) {
      if (counted(node.name)) around[node.name]--
      if (node.next) {
        node = node.next
        break
      }
      node = node.parent
      if (!node) break
    }
  }
  return {
    ...found,
    body,
    titles: new Set(titles),
    outside: outside
      .map((text) => text.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(`\n${border}\n`),
  }
}

/**
 * The words of an HTML page. A line break stands where a block or a table cell ends. A zero-width space stands where
 * another element begins or ends with no space there: a passage can begin and end at it.
 * The parser gets a vertical tab for a line break: its own line breaks take too much memory. In a `pre` it gets one for
 * each line break of the text, two form feeds for a tab and one for any other space. Two side by side part columns: a tab here.
 * A `pre` within one takes its builder: with one for each, a text would walk through those of all the `pre` around it.
 * The first element, whatever it is, starts the walk, so that it can begin at the `body` and go on behind an early end of
 * it. A page without one gets one: not every page, as a second copy of a long one takes too much memory.
 */
function pageText(body: string): HtmlText {
  const element = '<i></i>'
  let read: ReturnType<typeof survey> | undefined
  const page: FormatCallback = (elem, walk, builder) => {
    const first = (elem.parent as unknown as HtmlNode).children![0]!
    read = survey(first)
    const nodes: HtmlNode[] = []
    for (let node: HtmlNode | null = read.body ?? first; node; ) {
      nodes.push(node)
      while (node && !node.next) node = node.parent
      node = node && node.next
    }
    walk(nodes as typeof elem.children, builder)
  }
  const text = convert(body, {
    wordwrap: false,
    baseElements: { selectors: ['*'] },
    // Without the zero-width space, which is the mark here.
    whitespaceCharacters: ' \t\r\n\f',
    selectors: [
      ...blockTags.map((selector) => ({ selector, format: 'apart' })),
      ...['*', 'a', 'img', 'wbr'].map((selector) => ({ selector, format: 'between' })),
      { selector: 'title', format: 'title' },
      ...['annotation', 'annotation-xml'].map((selector) => ({ selector, format: 'none' })),
    ],
    formatters: {
      none: (elem, walk, builder) => {
        if (!read) page(elem, walk, builder, {})
      },
      between: (elem, walk, builder) => {
        if (!read) return page(elem, walk, builder, {})
        builder.addLiteral('\u200b')
        walk(elem.children, builder)
        builder.addLiteral('\u200b')
      },
      title: (elem, walk, builder) => {
        if (!read) return page(elem, walk, builder, {})
        const mark = read.titles.has(elem as HtmlNode) ? `\v${border}\v` : '\v'
        builder.addLiteral(mark)
        walk(elem.children, builder)
        builder.addLiteral(mark)
      },
      apart: (elem, walk, builder) => {
        if (!read) return page(elem, walk, builder, {})
        builder.addLiteral('\v')
        walk(
          elem.children,
          elem.name !== 'pre' || Object.hasOwn(builder, 'addInline')
            ? builder
            : Object.assign(Object.create(builder) as typeof builder, {
                addInline: (text: string) =>
                  builder.addLiteral(
                    text
                      .replace(/[\n-\r]/g, '\v')
                      .replace(/\t/g, '\f\f')
                      .replace(/[^\S\v\f]/g, '\f'),
                  ),
              }),
        )
        // What is read is let go, or the nodes of a long page and its text do not fit into the heap of the thread together.
        elem.children.length = 0
        // The next block brings its own: a page can have millions of them.
        if (!blockTags.includes((elem as { next?: { name?: string } | null }).next?.name ?? '')) builder.addLiteral('\v')
      },
    },
    limits: { maxInputLength: element.length + pageSizeLimit, maxBaseElements: 1 },
  })
    .replace(/\u200b+/g, '\u200b')
    .replace(/(?<!\S)\u200b|\u200b(?!\S)/g, '')
    .replace(/\f{2,}/g, '\t')
    .replace(/[^\S\v\t]+/g, ' ')
    .replace(/[ \t]?\v[ \t\v]*/g, '\n')
    .trim()
  if (!read) return pageText(element + body)
  const { refresh, base, script, bare, outside } = read
  return { text, outside, refresh, base, script, bare }
}
/** The body with a tab for the columns and the odd line breaks of a `pre` that holds no other. One in a comment or a script is none. */
const servedBody = (body: string) =>
  body.replace(
    /<!--(?:-?>|[^]*?(?:-->|$))|<script[\s>][^]*?(?:<\/script|$)|(<pre[\s>][^]*?(?:<\/pre(?![^\s>/])|$))/gi,
    (all, pre?: string) => pre?.replace(/[^\S\n]{2,}|[\v\f\r]/g, '\t') ?? all,
  )
/** The words of a text that is no HTML: more than one space, a tab or a line break can part two columns, and is a line break here. */
export const plainText = (text: string) =>
  text
    .replace(/\s{2,}|[\t-\r]/g, '\n')
    .replace(/[^\S\n]/g, ' ')
    .trim()
/** The strings of a JSON page, names included, decoded, and '' when it does not parse. */
function jsonStrings(body: string): string {
  try {
    JSON.parse(body)
  } catch {
    return ''
  }
  // Read from the page, not from the parsed value, which can be nested millions of levels deep.
  const strings: string[] = []
  for (let start = body.indexOf('"'); start >= 0; ) {
    let end = start + 1
    while (body[end] !== '"') end += body[end] === '\\' ? 2 : 1
    strings.push(JSON.parse(body.slice(start, end + 1)))
    start = body.indexOf('"', end + 1)
  }
  return strings.join(`\n${border}`)
}
const xmlEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** A page of an XML type with its entities decoded, once: those that XML itself knows. */
const xmlText = (body: string) =>
  plainText(
    body.replace(/&(?:(amp|lt|gt|quot|apos)|#(?:x([\da-f]{1,8})|(\d{1,8})));/gi, (all, name?: string, hex?: string, decimal?: string) => {
      if (name) return xmlEntities[name] ?? all
      const code = hex ? parseInt(hex, 16) : Number(decimal)
      return code > 0x10ffff ? all : String.fromCodePoint(code)
    }),
  )
/** What reads a page, here or in the thread. */
export const readers = { pageText, jsonStrings, xmlText }
/** The parser never pauses. A page up to this length holds the Host for up to half a second on a loaded machine. */
const shortPage = 64 * 1024
/** Room for the hungriest pages of 8 MiB tried: a heap that runs out can end the Host. A heap flag on the command of the Host replaces this limit. */
const threadHeapMb = 1024
/**
 * What the reader makes of the page; for a longer page in a thread that ends with the Attempt or after 20 seconds of its
 * own, as the HTML parser takes time that is quadratic in the nesting. Undefined when the page needs more time, stack or memory than it has.
 */
async function readBounded<R extends keyof typeof readers>(
  reader: R,
  body: string,
  attempt: AbortSignal,
): Promise<ReturnType<(typeof readers)[R]> | undefined> {
  let thread: Worker | undefined
  try {
    if (body.length <= shortPage) return readers[reader](body) as ReturnType<(typeof readers)[R]>
    const signal = AbortSignal.any([attempt, AbortSignal.timeout(pageTimeLimit)])
    thread = new Worker(new URL('./page-text.ts', import.meta.url), {
      workerData: { reader, body },
      resourceLimits: { stackSizeMb: 4, maxOldGenerationSizeMb: threadHeapMb },
    })
    // An error after the signal has no other listener, and would end the Host.
    thread.on('error', () => {})
    const [read] = await once(thread, 'message', { signal })
    return read
  } catch (error) {
    if ((error as Error).name === 'AbortError' || error instanceof RangeError || (error as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY')
      return undefined
    throw error
  } finally {
    await thread?.terminate()
  }
}
function charsetOf(type: string): string {
  try {
    return new MIMEType(type).params.get('charset') ?? ''
  } catch {
    return ''
  }
}
/** The labels the `meta` elements of the HTML declare, in order. */
function metaCharsets(html: string): string[] {
  const labels: string[] = []
  convert(html, {
    baseElements: { selectors: ['meta'], returnDomByDefault: false },
    selectors: [{ selector: 'meta', format: 'charset' }],
    formatters: {
      charset: ({ attribs }) => {
        labels.push(attribs.charset ?? (attribs['http-equiv']?.toLowerCase() === 'content-type' ? charsetOf(attribs.content ?? '') : ''))
      },
    },
  })
  return labels
}
function decoderFor(labels: string[]): TextDecoder | undefined {
  for (const label of labels)
    try {
      return new TextDecoder(label, { ignoreBOM: true })
    } catch {
      /* A label nobody knows. */
    }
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
// The form NFC. `normalize` alone takes time quadratic in a run of marks, so U+034F parts each 30 of them from the next, as in Unicode's Stream-Safe Text Format.
const composed = (text: string) => text.replace(/\p{M}{30}(?=\p{M})/gu, '$&\u034f').normalize('NFC')

// U+034F only before a mark, where `composed` puts it: one of the page's own at the end of a word stays, on both sides.
const dropped = /[\s`*|[\]\p{Cf}]+|\u034f(?=\p{M})/gu

/**
 * A text as it is matched: `flat` is `whole` without what is dropped. Of `places`, `at` has the place in `whole` of each
 * character of `flat`, and `parted`, in order, each digit of `flat` that a line break, a tab or a pipe parts from the digit before it.
 */
interface Normal {
  whole: string
  flat: string
  places(): { at: Uint32Array; parted: number[] }
}
function normalize(text: string): Normal {
  const whole = composed(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  const flat = whole.replace(dropped, '')
  let known: ReturnType<Normal['places']> | undefined
  return {
    whole,
    flat,
    places() {
      if (known) return known
      const at = new Uint32Array(flat.length)
      const parted: number[] = []
      let n = 0
      let i = 0
      for (const { 0: gap, index } of whole.matchAll(dropped)) {
        while (i < index) at[n++] = i++
        i += gap.length
        if (/[\n\t|]/.test(gap) && /^\p{Nd}{2}$/u.test(flat.slice(Math.max(0, n - 1), n + 1))) parted.push(n)
      }
      while (n < at.length) at[n++] = i++
      return (known = { at, parted })
    },
  }
}

/** The forms a passage matches in. */
function formsOf({ passages, plainPassages }: Quotation, i: number): Normal[] {
  return [passages[i], plainPassages?.[i]].flatMap((form) => {
    const normal = form === undefined ? undefined : normalize(form)
    return normal?.flat ? [normal] : []
  })
}

const hasWord = (text: Normal) => /[\p{L}\p{N}]/u.test(text.flat)
/** The passage with its `<br>` tags as line breaks, unless one parts a number, and without the one pair of quotation marks around it. */
function loosened({ whole, flat }: Normal): Normal[] {
  const untagged = /\p{Nd}[.,]?(?:<br\/?>)+[.,]?\p{Nd}/iu.test(flat) ? whole : whole.replace(/<br\s*\/?>/gi, '\n')
  const texts = /^".*"[.,;:…]*$/s.test(flat) ? [untagged, ...[whole, untagged].map((text) => text.replace(/"(.*)"/s, '$1'))] : [untagged]
  return [...new Set(texts)]
    .filter((text) => text !== whole)
    .map(normalize)
    .filter(hasWord)
}
/** The passage without the closing marks it ends in, if it ends in any. */
function unclosed(passage: Normal): Normal[] {
  const flat = passage.flat.replace(/(?<![.,;:…])[.,;:…]+$/, '')
  return flat === passage.flat ? [] : [{ ...passage, flat }].filter(hasWord)
}
/** What stands behind a passage whose closing marks are set aside. It never reads all 50 characters of a side, so that `$` is the end of the text. */
const closing = /^\p{Cf}{0,9}(?:(?:[.,;:…]\p{Cf}?){1,20}(?:\s|$)|\s{0,39}(?:[\n\v\f\r]|$))/u

/** Scripts that write no space between words: there an edge within a run of letters is no edge within a word. */
const unspaced =
  /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Bopo}\p{scx=Yiii}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}\p{scx=Tibt}\p{scx=Lana}\p{scx=Talu}\p{scx=Java}\p{scx=Bali}]/u
/** The letter before a passage can end an escape of JSON, a script or an address, such as the one of a line break; `\x` and `%` count for a mark or a space. */
const escapeEnd = /\\(?:[bfnrt]|u[0-9a-fA-F]{4})$|(?:\\x|%)(?:[0-2][0-9a-f]|3[a-f]|40|5[b-f]|60|7[b-f])$/i
/** What shows nothing and ends no word, unlike the zero-width space. */
const invisible = /(?!\u200b)\p{Cf}/gu

/** What stands before a place in a text and what stands after it. */
type Sides = [before: string, after: string]
const sidesIn =
  (whole: string) =>
  (at: number): Sides => [whole.slice(Math.max(0, at - 50), at), whole.slice(at, at + 50)]

const readEntity = compile({ wordwrap: false })
/** The same in HTML as served, where an entity next to the place is the character it stands for and a comment is nothing. What it reads for that counts in `search`. */
function sidesInMarkup(whole: string, search: { left: number }): (at: number) => Sides {
  const known = new Map<string, string>()
  const read = (entity: string) => {
    if (!known.has(entity)) {
      search.left -= 5_000
      // Between two letters, as the parser drops a space at an end.
      known.set(entity, readEntity(`x${entity}x`).slice(1, -1))
    }
    return known.get(entity)!
  }
  const sides = sidesIn(whole)
  return (place) => {
    let [before, after] = ['', '']
    let at = place
    // No word has more than a few of them side by side.
    for (let n = 0; n < 10; n++) {
      const [left] = sides(at)
      const entity = /&#?[a-z\d]+;$/i.exec(left)?.[0]
      if (entity) {
        before = read(entity) + before
        at -= entity.length
        continue
      }
      if (!left.endsWith('-->')) break
      const start = whole.lastIndexOf('<!--', at - 1)
      search.left -= 2 * (at - start)
      if (start < 0 || whole.indexOf('-->', start + 4) !== at - 3) break
      at = start
    }
    before = sides(at)[0] + before
    at = place
    for (let n = 0; n < 10; n++) {
      const [, right] = sides(at)
      const entity = /^&#?[a-z\d]+;?/i.exec(right)?.[0]
      if (entity) {
        after += read(entity)
        at += entity.length
        continue
      }
      if (!right.startsWith('<!--')) break
      const end = whole.indexOf('-->', at + 4)
      search.left -= (end < 0 ? whole.length : end) - at
      if (end < 0) break
      at = end + 3
    }
    return [before, after + sides(at)[1]]
  }
}

/**
 * Whether a place in the text is within a word or a number: between two letters, between two digits, or between a digit
 * and a full stop or comma that a digit follows. A full stop or comma after a letter, a closing mark, `%` or
 * another full stop belongs to no number.
 */
function isWithin([left, right]: Sides): boolean {
  const before = left.replace(invisible, '')
  const after = right.replace(invisible, '')
  if (/^\p{Nd}/u.test(after) ? /(?:\p{Nd}|(?<![\p{L}\p{M}\p{Pe}\p{Pf}"'%.])[.,])$/u.test(before) : /\p{Nd}$/u.test(before) && /^[.,]\p{Nd}/u.test(after))
    return !escapeEnd.test(before)
  return /^[\p{L}\p{M}]/u.test(after) && /[\p{L}\p{M}]$/u.test(before) && !unspaced.test([...after][0]! + [...before].at(-1)!) && !escapeEnd.test(before)
}

/** What one check may search: 160 walks over a page of the largest size. A place looked at costs as much as 2,000 characters and the passage. */
const searchLimit = 160 * pageSizeLimit
/**
 * Whether the text says the passage: with whole words and numbers at its edges, and with no digits side by side that a
 * line break, a tab or a pipe parts in the text. Undefined when `search` has nothing left before that is known. `closedIn` are
 * texts with the `flat` of this one, in each of which `closing` must stand behind the passage.
 */
function says(text: Normal, passage: Normal, search: { left: number }, sides = sidesIn(text.whole), closedIn: Normal[] = []): boolean | undefined {
  const { flat } = passage
  let from = -1
  // The passage parts the digits too, or it is not what the text says.
  const joinsParted = () => {
    const { parted } = text.places()
    const own = passage.places().at
    let low = 0
    for (let high = parted.length; low < high; ) {
      const middle = (low + high) >> 1
      if (parted[middle]! > from) high = middle
      else low = middle + 1
    }
    for (; parted[low]! < from + flat.length; low++) if (own[parted[low]! - from] === own[parted[low]! - from - 1]! + 1) return true
    return false
  }
  while (search.left > 0) {
    const next = text.flat.indexOf(flat, from + 1)
    search.left -= next < 0 ? text.flat.length - from : next - from + 2_000 + flat.length
    if (next < 0) return false
    from = next
    const { at } = text.places()
    const last = from + flat.length - 1
    if (!closedIn.every(({ whole, places }) => closing.test(sidesIn(whole)(places().at[last]! + 1)[1]))) continue
    if (!joinsParted() && !isWithin(sides(at[from]!)) && !isWithin(sides(at[last]! + 1))) return true
  }
  return undefined
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
function severalWords(text: string): boolean {
  let words = 0
  for (const { isWordLike } of segmenter.segment(text)) if (isWordLike && ++words > 1) return true
  return false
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
  const wanted = passages.map(({ plain }) =>
    plain
      .split(wordEnd)
      .map(wordKey)
      .filter(Boolean)
      .map((key) => {
        if (!ids.has(key)) ids.set(key, ids.size + 1)
        return ids.get(key)!
      }),
  )
  const words = text.split(wordEnd)
  // 0 is a word of no passage, -1 only marks.
  const page = new Int32Array(words.length)
  for (let i = 0; i < words.length; i++) {
    const key = wordKey(words[i]!)
    page[i] = key ? (ids.get(key) ?? 0) : -1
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
      if (shared > most) {
        most = shared
        from = i - n + 1
      }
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
          if (count > best) {
            best = count
            start = base + (matched % unit) - n
            end = base + j + n - i + 1
          }
        }
        row[i] = cell
        diagonal = above
      }
    }
    if (best * 10 < 7 * n) return ''
    // Without a quotation mark, a control or a format character, the words cannot end or disguise the quoted part of their line.
    const near = excerpt(
      words
        .slice(Math.max(0, start), end)
        .map((word) => word.slice(0, 200))
        .join('')
        .replace(/"/g, "'")
        .replace(/\p{Cf}/gu, '')
        .replace(/\p{Cc}/gu, ' '),
    )
    const { written } = passages[p]!
    if (written.replace(/\s+/g, ' ').length <= 200) return `"${near}"`
    // The words of the passage shown in full, without the link addresses, of which the last can be cut.
    let shown = 0
    for (const word of excerpt(written)
      .replace(/\]\((?:[^()]|\([^()]*\)?)*(?:\)|$)/g, '')
      .split(wordEnd))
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

/** What a page of at most 300 characters says when a script has to make its text. */
const needsJavaScript =
  /\b(?:enable|activate|allow|turn on|requires?|needs?) (?:JavaScript|JS)\b|\b(?:JavaScript|JS) (?:is|must be|has to be|needs to be) (?:currently )?(?:disabled|enabled|not enabled|required|turned off|turned on)\b/i

/** All that a page shows that has still to load its text. No text fits it in two ways, which could take exponential time. */
const loadingNotice = new RegExp(
  `^(?:(?:${[
    'loading(?: (?:the )?(?:page|content|app|application))?',
    'please wait(?: while (?:the page is )?loading)?',
    'wird geladen',
    'bitte warten',
    'chargement(?: en cours)?',
    'veuillez patienter',
    'cargando',
    'caricamento(?: in corso)?',
    'carregando',
    'загрузка',
    '加载中',
    '載入中',
    '読み込み中',
  ].join('|')})[\\s.…,!]*)+$`,
  'i',
)

/** Whether the first `meta` refresh of the page names an address other than the page's own that a browser would open. */
function leadsOn({ refresh, base }: HtmlText, own: URL): boolean {
  if (!refresh) return false
  const target = URL.parse(refresh, URL.parse(base ?? '', own) ?? own)
  const bare = ({ href }: URL) => href.split('#')[0]
  return target !== null && /^https?:$/.test(target.protocol) && bare(target) !== bare(own)
}

/** A page text without the marks of its reader. */
const unmarked = (text: string) => text.replace(/\u200b|\ud800\n|\n?\ud800$/g, '')

/** Whether all that an HTML page shows is its title, which it does without a `body` tag, beside a script. */
function onlyTitle(body: string, words: string): boolean {
  if (!/<script[\s>]/i.test(body)) return false
  const title = /<title(?:\s[^<>]*)?>[^<]*<\/title/i.exec(body.slice(0, 64 * 1024))?.[0]
  return title !== undefined && unmarked(pageText(`${title}>`).text).replace(/\s+/g, ' ') === words
}

export async function openPage(address: string, attempt: AbortSignal, resolve: ResolveAddress = publicAddress, attemptId?: string): Promise<Page> {
  const timeout = AbortSignal.timeout(pageTimeLimit)
  const signal = AbortSignal.any([attempt, timeout])
  try {
    let url = new URL(address)
    const { pathname } = url
    for (let redirects = 0; ; redirects++) {
      signal.throwIfAborted()
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { reason: 'unsupported scheme' }
      if (url.username || url.password) return { reason: 'credentials in address' }
      const pinned = await abortable(resolve(url.hostname), signal)
      const family = isIP(pinned)
      // The URL (including TLS server name and Host) stays intact; DNS cannot change the destination.
      const agent = new Agent({
        connect: {
          lookup: (_host, options, callback) => {
            if (options.all) callback(null, [{ address: pinned, family }])
            else callback(null, pinned, family)
          },
        },
      })
      try {
        const response = await request(url, {
          dispatcher: agent,
          method: 'GET',
          signal,
          headers: { 'user-agent': 'System-citations/1', 'accept-encoding': 'identity' },
        })
        // A body that is not read to its end goes with the agent.
        response.body.on('error', () => {})
        if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
          if (redirects >= 5) return { reason: 'too many redirects' }
          const location = response.headers.location
          if (typeof location !== 'string') return { reason: 'redirect without address' }
          url = new URL(location, url)
          continue
        }
        if (response.statusCode < 200 || response.statusCode >= 300) return { reason: `HTTP ${response.statusCode}` }
        // A repeated header arrives as one value, its values joined by commas; the first governs.
        const contentType = String(response.headers['content-type'] ?? '').match(/^(?:"(?:\\.|[^"\\])*"?|[^,"])*/)![0]
        const type = contentType.split(';')[0]!.trim().toLowerCase()
        const pdf = type === 'application/pdf'
        const json = /^(?:application\/(?:[\w.+-]+\+)?|text\/)json$/.test(type)
        if (!(pdf || json || type.startsWith('text/'))) return { reason: 'not text' }
        const encoding = response.headers['content-encoding']
        if (encoding && encoding !== 'identity') return { reason: 'encoded body' }
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of response.body) {
          size += chunk.length
          if (size > pageSizeLimit) return { reason: 'page too large' }
          chunks.push(Buffer.from(chunk))
        }
        const place = url.origin + url.pathname
        const moved = redirects && place !== address ? { movedTo: place } : {}
        if (pdf) {
          const read = await pdfText(Buffer.concat(chunks), { signal: attempt, seconds: pageTimeLimit / 1000, characters: pageSizeLimit, attempt: attemptId })
          attempt.throwIfAborted()
          return 'text' in read ? { body: '', text: read.text, partial: 'words not in the text of the PDF', ...moved } : read
        }
        const body = decodePage(Buffer.concat(chunks), contentType, type === 'text/html')
        const read = type === 'text/html' ? await readBounded('pageText', body, attempt) : undefined
        const text = type === 'text/html' ? read?.text : /^text\/(?:[\w.+-]+\+)?xml$/.test(type) ? await readBounded('xmlText', body, attempt) : plainText(body)
        const strings = json ? await readBounded('jsonStrings', body, attempt) : ''
        attempt.throwIfAborted()
        if (text === undefined) return { reason: 'page too complex' }
        const shown = unmarked(text)
        // The length is tested first: a pattern never runs on a long string.
        const words = read && shown.length <= 300 ? shown.replace(/\s+/g, ' ') : undefined
        if (
          words !== undefined &&
          (/^(?:Checking your browser before accessing|Request unsuccessful\.\s*Incapsula incident ID:|(?:Just a moment(?:\.\.\.|…)\s*)+$)/i.test(words) ||
            body.includes('_cf_chl_opt') ||
            (!words && body.length <= 1000 && /<script\b[^>]*\ssrc\s*=\s*["']\/_Incapsula_Resource\?/i.test(body.replace(/<!--[\s\S]*?(?:-->|$)/g, ''))))
        )
          return { reason: 'browser check' }
        const partial =
          response.statusCode === 202
            ? 'HTTP 202'
            : strings === undefined
              ? 'page too complex'
              : !shown || (words !== undefined && onlyTitle(body, words))
                ? 'no page text'
                : words !== undefined && (needsJavaScript.test(words) || (read!.script && !read!.bare))
                  ? 'needs JavaScript'
                  : words !== undefined && leadsOn(read!, url)
                    ? 'leads on to another page'
                    : words !== undefined && read!.script && loadingNotice.test(read!.bare)
                      ? 'still loading'
                      : redirects && url.pathname === '/' && pathname !== '/'
                        ? `redirected to the home page ${place}`
                        : undefined
        return {
          body: servedBody(body),
          text,
          ...(read?.outside ? { outside: read.outside } : {}),
          ...(strings ? { strings } : {}),
          ...(partial === undefined ? {} : { partial }),
          ...moved,
        }
      } finally {
        await agent.destroy()
      }
    }
  } catch (error) {
    return {
      reason: attempt.aborted
        ? 'cancelled'
        : timeout.aborted
          ? 'timed out'
          : error instanceof Error && error.message === 'not public'
            ? 'not public'
            : 'request failed',
    }
  }
}

/**
 * One run has one page map; no page or failure survives into the next Attempt. `earlier` are texts of the same Work
 * with their checks: when those found all that is missing now, the block says so.
 */
export async function checkCitations(
  input: { step: string; text: string },
  signal: AbortSignal,
  resolve?: ResolveAddress,
  earlier: { text: string }[] = [],
  attemptId?: string,
) {
  const quotations = readQuotations(input.text)
  // Of a page, the passages it does not hold, each with the nearest words there, or undefined when the search met its bound; its text is not kept.
  const pages = new Map<string, { reason: string } | ReturnType<typeof compare>>()
  let searches = 40
  const search = { left: searchLimit }
  const compare = (address: string, page: Exclude<Page, { reason: string }>) => {
    const all = page.outside ? `${page.text}\n${border}\n${page.outside}` : page.text
    const text = normalize(all)
    const body = normalize(page.body)
    const bodySides = sidesInMarkup(body.whole, search)
    // The page text writes two spaces of a plain text as a line break, the body a line break that HTML shows as a space.
    const closedIn = body.flat === text.flat ? [text, body] : [text]
    // The strings of a JSON page: as a page text, and as they are.
    const decoded = page.strings === undefined ? undefined : [normalize(plainText(page.strings)), normalize(page.strings)]
    const absent = new Map<Quotation, Map<number, string | undefined>>()
    const searched: { quotation: Quotation; i: number }[] = []
    // What is missing in all of the page as served is looked for in its strings, so that this takes no bound from a passage of this page that is there.
    for (const strings of decoded ? [undefined, decoded] : [undefined])
      for (const quotation of quotations.slice(0, 40))
        if (quotation.address === address) {
          const missed = absent.get(quotation) ?? new Map<number, string | undefined>()
          absent.set(quotation, missed)
          quotation.passages.forEach((_, i) => {
            if (strings && !missed.has(i)) return
            let bounded = false
            const holds = (where: Normal, form: Normal, sides?: (at: number) => Sides, closedIn?: Normal[]) => {
              const said = says(where, form, search, sides, closedIn)
              bounded ||= said === undefined
              return said
            }
            const [shown, ends] = strings ? [strings[0]!, strings] : [text, closedIn]
            const stands = (form: Normal) => holds(shown, form) || (body.flat !== text.flat && severalWords(form.whole) && holds(body, form, bodySides))
            const forms = formsOf(quotation, i)
            missed.delete(i)
            if (forms.some(stands)) return
            const loose = forms.flatMap(loosened)
            if (loose.some(stands) || [...forms, ...loose].flatMap(unclosed).some((form) => holds(shown, form, undefined, ends))) return
            missed.set(i, bounded ? undefined : '')
            if (strings === decoded && !bounded && searches > 0 && page.partial === undefined) {
              searches--
              searched.push({ quotation, i })
            }
          })
        }
    if (searched.length)
      nearestPassages(
        composed(all.replaceAll(`${border}\n`, '')),
        searched.map(({ quotation, i }) => ({
          plain: composed((quotation.plainPassages ?? quotation.passages)[i]!),
          written: composed(quotation.passages[i]!),
        })),
      ).forEach((words, k) => absent.get(searched[k]!.quotation)!.set(searched[k]!.i, words))
    return { absent, partial: page.partial, movedTo: page.movedTo }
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
    if (!address) {
      counts.withoutSource++
      continue
    }
    let page: { reason: string } | ReturnType<typeof compare>
    if (index >= 40) page = { reason: 'quotation limit' }
    else if (pages.has(address)) page = pages.get(address)!
    else if (pages.size >= 20) page = { reason: 'address limit' }
    else {
      const opened = await openPage(address, signal, resolve, attemptId)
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
      const unproven = page.partial ?? ([...absences.values()].includes(undefined) ? 'search limit' : undefined)
      const proven = page.partial === undefined && [...absences.values()].some((nearest) => nearest !== undefined)
      for (const [i, passage] of passages.entries()) {
        const label = `[${input.step}:${start + i}]`
        const nearest = absences.get(i)
        if (!absences.has(i)) details.push(`- found: ${label} "${excerpt(passage).slice(0, 80)}"`)
        else if (page.partial !== undefined || nearest === undefined) miss(quotation, i)
        else {
          miss(quotation, i)
          const absent = `${label} "${excerpt(passage)}" at ${address}${page.movedTo === undefined ? '' : ` (redirected to ${page.movedTo})`}`
          first ??= absent
          details.push(`- not found: ${absent}${nearest && `; nearest on the page: ${nearest}`}`)
        }
      }
      if (absences.size && unproven !== undefined) details.push(`- not opened: ${address} (${unproven})`)
      if (!absences.size) counts.found++
      else if (proven) counts.notFound++
      else counts.notOpened++
    }
  }
  const verdict = counts.notFound ? 'fail' : quotations.length && counts.found === quotations.length ? 'pass' : 'no verdict'
  const summary = `${quotations.length} quotations: ${counts.found} found, ${counts.notFound} not found, ${counts.notOpened} not opened, ${counts.withoutSource} without a source.`
  const hash = createHash('sha256').update(input.text).digest('hex')
  const block = [
    `Citation check (citations, version 6) of step ${input.step}, sha256 ${hash}: ${verdict}`,
    summary,
    ...details,
    ...(missing && missing === known ? ['The passages not found or not opened here were found by an earlier citation check of this Work.'] : []),
    "This check shows the words are on the page, not that the report's claim follows from them.",
  ].join('\n')
  return { verdict, text: `${input.text}\n\n---\n${block}`, reason: first ? `${summary} First not found: ${first}` : undefined }
}

const blockHeader = /^Citation check \(citations, version (\d+)\) of step (\S+), sha256 [0-9a-f]+: /
const marker = '\n\n---\nCitation check ('
const labelPattern = /\[([^\s\[\]:]+):([0-9]+)\]/g

/** The quotations of the text the check appended its block to, as that block numbers them, and the labels it lists as found: the last block counts. */
function checkedText(text: string): { quotations: Written[]; found: Map<string, Set<number>> } {
  const at = text.lastIndexOf(marker)
  const found = new Map<string, Set<number>>()
  let step: string | undefined
  let version = 0
  for (const line of text.slice(at < 0 ? text.length : at).split(/\r?\n/)) {
    const header = line.match(blockHeader)
    if (header) {
      version = Number(header[1])
      step = header[2]!
      found.set(step, new Set())
      continue
    }
    const listed = line.match(/^- found: \[([^\s\[\]:]+):([0-9]+)\]/)
    if (step !== undefined && listed?.[1] === step) found.get(step)!.add(Number(listed[2]))
  }
  const checked = at < 0 ? text : text.slice(0, at)
  // Below version 6 the check numbered what a code fence holds too.
  return { quotations: quotationsOf(version < 6 ? checked.split(/\r?\n/) : linesOf(checked)), found }
}

const beforeLastDot = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : undefined)

/**
 * The checked text a label's name means: the one of that name, or else the only one whose name is the same before its
 * last dot, or is the label's name before its own last dot.
 */
function meant<T>(sources: Map<string, T>, name: string): T | undefined {
  if (sources.has(name)) return sources.get(name)
  const stem = beforeLastDot(name)
  const fits = [...sources.keys()].filter((step) => {
    const own = beforeLastDot(step)
    return own !== undefined && (own === name || own === stem)
  })
  return fits.length === 1 ? sources.get(fits[0]!) : undefined
}

const listItem = /^\s*(?:[-*+]|[0-9]+[.)])\s+/
/** A heading, a table row, a quotation or its source, a code fence, also in a list item, or a line in it, or a rule or heading's underline. */
const notAStatement = /^\0|^\s*(?:#{1,6}\s|\||>|Source:|(?:(?:[-*+]|[0-9]+[.)])\s+)*(?:```|~~~)|([-=*_])(?:\s*\1){2,}\s*$)/

interface Passage {
  lines: string[]
  address: string
  forms: string[]
}

/** By step, the passages its last check lists as found, by number. */
function checkedSources(checkedTexts: { text: string }[]): Map<string, Map<number, Passage>> {
  const sources = new Map<string, Map<number, Passage>>()
  for (const { text } of checkedTexts) {
    const { quotations, found } = checkedText(text)
    const passages = quotations.flatMap((quotation) =>
      quotation.runs.map((lines, i) =>
        quotation.address ? { lines, address: quotation.address, forms: formsOf(quotation, i).map(({ flat }) => flat) } : undefined,
      ),
    )
    for (const [step, numbers] of found)
      sources.set(
        step,
        new Map(
          [...numbers].flatMap((number) => {
            const passage = passages[number - 1]
            return passage ? [[number, passage] as const] : []
          }),
        ),
      )
  }
  return sources
}

/** Finds the passage with the words and the address of one that a check found. */
function foundPassages(sources: Map<string, Map<number, Passage>>): (quotation: Quotation, i: number) => Passage | undefined {
  const byWords = new Map<string, Passage>()
  for (const source of sources.values())
    for (const passage of source.values()) for (const form of passage.forms) byWords.set(`${passage.address} ${form}`, passage)
  return (quotation, i) =>
    formsOf(quotation, i)
      .map(({ flat }) => byWords.get(`${quotation.address} ${flat}`))
      .find(Boolean)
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
    if (!line.trim()) {
      reachesSource[i] = isSource(lines[i + 1])
      continue
    }
    const labelled = isLabelled(line)
    const opened = line.replace(/^\s*(?:(?:[-*+]|[0-9]+[.)])\s+)+(?=>\s*\S)/, '')
    if (labelled || !overLabels) out[i] = opened
    overLabels = labelled && opened.trimStart().startsWith('>')
    reachesSource[i] = isSource(line) || (!!reachesSource[i + 1] && !labelled && !listItem.test(line) && !notAStatement.test(line))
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
  const lines = withAllQuotationLines(linesOf(input.text))
  const empty = (line: string) => line.trimStart().startsWith('>') && !line.trimStart().slice(1).trim()
  /** What the lines of a quotation name, in order: each label, and each passage in words of the text's own. */
  const itemsOf = ({ start, end, address }: Written) => {
    const items: { name: string; passage?: Passage }[] = []
    let words: string[] = []
    const close = () => {
      if (words.length) items.push({ name: ownWords, passage: foundAs({ ...parseQuotations(words.join('\n'))[0]!, address }, 0) })
      words = []
    }
    for (const line of lines.slice(start, end).filter((line) => line.trimStart().startsWith('>'))) {
      const labels = [...line.matchAll(labelPattern)] as unknown as [string, string, string][]
      if (!labels.length && !empty(line)) {
        words.push(line)
        continue
      }
      close()
      for (const [name, step, n] of labels) items.push({ name, passage: meant(sources, step)?.get(Number(n)) })
    }
    close()
    return items
  }
  const quotations = new Map(quotationsOf(lines).map((quotation) => [quotation.start, quotation]))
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
    const own = names.every((name) => name === ownWords)
    const named = [...new Set(names)].join(', ')
    let end = out.length
    while (end > floor && (!out[end - 1]!.trim() || empty(out[end - 1]!))) end--
    let start = end
    while (start > floor && out[start - 1]!.trim() && !notAStatement.test(out[start - 1]!)) start--
    if (start === end || /:[*_]*\s*$/.test(out[end - 1]!))
      paragraph(own ? `Left out: ${ownWords}.` : `Left out: a passage, as no citation check lists it as found (${named}).`)
    else {
      const prefix = out[start]!.match(listItem)?.[0] ?? out[start]!.match(/^\s*/)![0]
      out.splice(
        start,
        Infinity,
        `${prefix}Left out: a statement, as ${own ? `it rests on ${ownWords}` : `no citation check lists its passage as found (${named})`}.`,
      )
    }
    floor = out.length
  }
  for (let i = 0; i < lines.length; ) {
    // The quotations from here on that only blank lines part, each a group; one of empty quotation lines names nothing.
    const groups: ReturnType<typeof itemsOf>[] = []
    let end = i
    let k = i
    while (k < lines.length) {
      const quotation = quotations.get(k)
      if (!quotation && (k === i || lines[k]!.trim())) break
      const items = quotation ? itemsOf(quotation) : []
      k = quotation?.end ?? k + 1
      if (items.length) {
        groups.push(items)
        end = k
      }
    }
    if (!groups.length) {
      if (floor && out.length === floor && lines[i]!.trim() && !listItem.test(lines[i]!)) out.push('') // Else it renders as part of the "Left out" line.
      // All that was scanned goes at once: to scan it again from each of its lines takes quadratic time.
      do out.push(lines[i++]!)
      while (i < k)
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
      const write = () => {
        if (quotation) paragraph(...quotation.lines, '', `Source: ${quotation.address}`)
      }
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
  return { text: out.map((line) => (line.startsWith(code) ? line.slice(code.length) : line)).join('\n') }
}
