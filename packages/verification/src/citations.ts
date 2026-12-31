import { createHash } from 'node:crypto'
import dns from 'node:dns/promises'
import { once } from 'node:events'
import { Agent, request } from 'undici'
import { BlockList, isIP } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { MIMEType } from 'node:util'
import { Worker } from 'node:worker_threads'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { compile, convert, type FormatCallback } from 'html-to-text'
import { pdfText } from './pdf-text.ts'
import { code, linesOf, quotationsAt, quotationsOf, readQuotations, type Quotation, type Written } from './quotations.ts'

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
/** For the download with its redirects, the paper of a service and the wait for it, and again in full for the conversion in a thread. */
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
/**
 * Stands in a text for a tag that formats words, which can be within a number or a word: no passage joins two digits
 * across it, or begins or ends at it between two letters or digits. A zero-width space stands for any other tag: there a
 * passage can begin and end. The character is deprecated; one that a page has itself counts as such a tag.
 */
const wordTag = '\u206a'
/** Stands for the start of a reference mark. With a zero-width space in it, a passage can end before its digits behind a letter. */
const referenceTag = `${wordTag}\u200b${wordTag}`
/** A text with at most three of these marks side by side, which still begin, end and are mixed as before, and none at a space. */
const tidyTags = (text: string) =>
  text
    .replace(/([\u200b\u206a])\1+/g, '$1')
    .replace(/(?:\u206a\u200b)+(?=\u206a\u200b)/g, '')
    .replace(/(?<!\S)[\u200b\u206a]{1,3}|[\u200b\u206a]{1,3}(?!\S)/g, '')
/** The elements of HTML that format words, also within one. */
const htmlWordTags = 'b|strong|i|em|u|s|small|mark|sub|sup'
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
  /** Whether a script runs that can make the text, and whether the page has words outside `noscript`, `template` and titles. */
  script: boolean
  words: boolean
}
/** Reads the nodes in the order of the page, without recursion, as they can nest deeper than the stack. `titles` are those to part from the text around them. */
function survey(first: HtmlNode | null) {
  let body: HtmlNode | undefined
  let titles: HtmlNode[] = []
  const outside: string[] = []
  const found: Pick<HtmlText, 'script' | 'words'> = { script: false, words: false }
  // How many of these are around the node: a title in the first is no title of the page, and what is in the second does nothing.
  const around = { svg: 0, template: 0, noscript: 0 }
  const counted = (name?: string): name is keyof typeof around => name !== undefined && Object.hasOwn(around, name)
  const titleText = (title: HtmlNode) => title.children?.map(({ data }) => data ?? '').join('') ?? ''
  const enter = (node: HtmlNode): boolean => {
    const { type, name, attribs = {} } = node
    if (type === 'text') {
      if (!found.words && !around.template && !around.noscript && /[^\s\p{Cf}]/u.test(node.data!)) found.words = true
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
    if (name === 'meta' && attribs.name?.trim().toLowerCase() === 'description') outside.push(attribs.content ?? '')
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
 * The words of an HTML page. A line break stands where a block or a table cell ends. Where another
 * element begins or ends with no space there stands `wordTag`, when it formats words or is within one that does, or a zero-width space.
 * The parser gets a vertical tab for a line break: its own line breaks take too much memory. In a `pre` it gets one for
 * each line break of the text, two form feeds for a tab and one for any other space. Two side by side part columns: a tab here.
 * A `pre` within one takes its builder: with one for each, a text would walk through those of all the `pre` around it.
 * The first element, whatever it is, starts the walk, so that it can begin at the `body` and go on behind an early end of
 * it. A page without one gets one: not every page, as a second copy of a long one takes too much memory.
 */
function pageText(body: string): HtmlText {
  const element = '<i></i>'
  let read: ReturnType<typeof survey> | undefined
  // How many elements that format words, and how many `sup`, are around what is read.
  const around = { words: 0, sup: 0 }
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
  const converted = convert(body, {
    wordwrap: false,
    baseElements: { selectors: ['*'] },
    // Without the zero-width space, which is a mark here.
    whitespaceCharacters: ' \t\r\n\f',
    selectors: [
      ...blockTags.map((selector) => ({ selector, format: 'apart' })),
      ...['*', 'a', 'img', 'wbr'].map((selector) => ({ selector, format: 'between' })),
      ...htmlWordTags.split('|').map((selector) => ({ selector, format: 'words' })),
      { selector: 'title', format: 'title' },
      ...['annotation', 'annotation-xml'].map((selector) => ({ selector, format: 'none' })),
    ],
    formatters: {
      none: (elem, walk, builder) => {
        if (!read) page(elem, walk, builder, {})
      },
      between: (elem, walk, builder) => {
        if (!read) return page(elem, walk, builder, {})
        const held = around.words && elem.name !== 'img' && elem.name !== 'wbr'
        builder.addLiteral(!held ? '\u200b' : around.sup && elem.name === 'a' ? referenceTag : wordTag)
        walk(elem.children, builder)
        builder.addLiteral(held ? wordTag : '\u200b')
      },
      words: (elem, walk, builder) => {
        if (!read) return page(elem, walk, builder, {})
        const sup = elem.name === 'sup' ? 1 : 0
        around.words++
        around.sup += sup
        builder.addLiteral(wordTag)
        walk(elem.children, builder)
        builder.addLiteral(wordTag)
        around.words--
        around.sup -= sup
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
  const text = tidyTags(converted)
    .replace(/\f{2,}/g, '\t')
    .replace(/[^\S\v\t]+/g, ' ')
    .replace(/[ \t]?\v[ \t\v]*/g, '\n')
    .trim()
  if (!read) return pageText(element + body)
  const { script, words, outside } = read
  return { text, outside, script, words }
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
const paperWordTags =
  'bold|italic|monospace|overline|roman|sans-serif|sc|strike|underline|sub|sup|styled-content|named-content|fixed-case|abbrev|xref|ext-link|uri|email|inline-supplementary-material'
/**
 * The tags of a paper, in JATS, that format words inside a sentence. Every other tag stays in the text, so that no passage
 * is found across it: it can part two paragraphs or cells, or stand for what the text lacks, such as an image or a formula.
 * With each tag come the words up to the next one, and the start of the closing tag that ends its element there.
 */
const inlineTag = new RegExp(String.raw`<(\/?)(${paperWordTags})(?:[\s/][^<>]*)?>(?=([^<]*)(<\/\2[\s>])?)`, 'g')
/** An element of a paper that formats nothing but spaces. An empty `sub` or `sup` can stand for a mark that the text lacks. */
const formattedSpace = /<(bold|italic|monospace|overline|roman|sans-serif|sc|strike|underline)(?:\s[^<>]*)?>((?:\s|&#(?:x0*[aA]0|0*160);)+)<\/\1\s*>/g
/** An opening tag stays in the text when its element has no words, as it stands for what the text lacks. */
const withoutInline = (xml: string) =>
  xml.replace(formattedSpace, '$2').replace(inlineTag, (tag, slash: string, name: string, words: string, end?: string) => {
    if (!slash && (tag.endsWith('/>') || (end && !xmlText(words)))) return tag
    return !slash && name === 'xref' ? referenceTag : wordTag
  })
/**
 * The text of a paper as `xmlText` reads it, with `wordTag` for each tag that `withoutInline` takes out, as in `pageText`.
 * '' when its first `body` element is missing or holds no words.
 */
function paperText(xml: string): string {
  const shown = xml.replace(/<!--[^]*?(?:-->|$)/g, '')
  const start = shown.search(/<body(?:\s[^<>]*)?(?<!\/)>/)
  if (start < 0) return ''
  const end = shown.indexOf('</body', start)
  const words = shown.slice(start, end < 0 ? undefined : end).replace(/<[^<>]*>/g, '')
  return /\S/.test(words) ? tidyTags(xmlText(withoutInline(xml))) : ''
}
/** What reads a page, here or in the thread. */
export const readers = { pageText, jsonStrings, xmlText, paperText }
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
 * character of `flat`, and `parted`, in order, each digit of `flat` that a line break, a tab, a pipe or a tag that formats words parts from the digit before it.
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
        if (/[\n\t|\u206a]/.test(gap) && /^\p{Nd}{2}$/u.test(flat.slice(Math.max(0, n - 1), n + 1))) parted.push(n)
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
/** What shows nothing and ends no word, unlike the zero-width space, and is no `wordTag`. */
const invisible = /(?![\u200b\u206a])\p{Cf}/gu
/** What stands behind a passage that ends before a reference mark of digits, or before digits in an element that can stand apart. */
const digitsApart = /^\p{Cf}*\u200b\p{Cf}*\p{Nd}+(?![\p{L}\p{M}\p{N}])/u

/** What stands before a place in a text and what stands after it. */
type Sides = [before: string, after: string]
const sidesIn =
  (whole: string) =>
  (at: number): Sides => [whole.slice(Math.max(0, at - 50), at), whole.slice(at, at + 50)]

const markupWordTags = new RegExp(`^(?:${htmlWordTags}|${paperWordTags})$`)
const readEntity = compile({ wordwrap: false })
/** The same in HTML as served, where an entity next to the place is the character it stands for, a comment is nothing and a tag its mark. What it reads for that counts in `search`. */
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
  const markOf = (tag: string) => {
    const name = /^<\/?([a-z][\w-]*)(?=[\s/>])/i.exec(tag)?.[1]?.toLowerCase()
    return name === undefined || blockTags.includes(name) ? undefined : markupWordTags.test(name) ? wordTag : '\u200b'
  }
  // Which element holds which is not known here: beside a tag that formats words, any other counts as one.
  const marked = (passed: string) => (passed.includes(wordTag) ? passed.replaceAll('\u200b', wordTag) : passed)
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
      if (left.endsWith('>') && !left.endsWith('-->')) {
        const start = whole.lastIndexOf('<', at - 1)
        search.left -= at - start
        const mark = start < 0 || whole.indexOf('>', start) !== at - 1 ? undefined : markOf(whole.slice(start, at))
        if (!mark) break
        before = mark + before
        at = start
        continue
      }
      if (!left.endsWith('-->')) break
      const start = whole.lastIndexOf('<!--', at - 1)
      search.left -= 2 * (at - start)
      if (start < 0 || whole.indexOf('-->', start + 4) !== at - 3) break
      at = start
    }
    before = sides(at)[0] + marked(before)
    at = place
    for (let n = 0; n < 10; n++) {
      const [, right] = sides(at)
      const entity = /^&#?[a-z\d]+;?/i.exec(right)?.[0]
      if (entity) {
        after += read(entity)
        at += entity.length
        continue
      }
      const mark = markOf(right)
      if (mark) {
        const end = whole.indexOf('>', at)
        search.left -= (end < 0 ? whole.length : end) - at
        if (end < 0) break
        after += mark
        at = end + 1
        continue
      }
      if (!right.startsWith('<!--')) break
      const end = whole.indexOf('-->', at + 4)
      search.left -= (end < 0 ? whole.length : end) - at
      if (end < 0) break
      at = end + 3
    }
    return [before, marked(after) + sides(at)[1]]
  }
}

/**
 * Whether a place in the text is within a word or a number: between two letters, between two digits, or between a digit
 * and a full stop or comma that a digit follows. A full stop or comma after a letter, a closing mark, `%` or
 * another full stop belongs to no number. At a tag that formats words, between any two letters or digits, but for `digitsApart` behind a letter.
 */
function isWithin([left, right]: Sides): boolean {
  const before = left.replace(invisible, '')
  const after = right.replace(invisible, '')
  if (before.endsWith(wordTag) || after.startsWith(wordTag)) {
    const [last, next] = [before.replace(/\p{Cf}+$/u, ''), after.replace(/^\p{Cf}+/u, '')]
    if (!/[\p{L}\p{M}\p{N}]$/u.test(last) || !/^[\p{L}\p{M}\p{N}]/u.test(next) || escapeEnd.test(last)) return false
    return !unspaced.test([...next][0]! + [...last].at(-1)!) && !(/[\p{L}\p{M}]$/u.test(last) && digitsApart.test(after))
  }
  if (/^\p{Nd}/u.test(after) ? /(?:\p{Nd}|(?<![\p{L}\p{M}\p{Pe}\p{Pf}"'%.])[.,])$/u.test(before) : /\p{Nd}$/u.test(before) && /^[.,]\p{Nd}/u.test(after))
    return !escapeEnd.test(before)
  return /^[\p{L}\p{M}]/u.test(after) && /[\p{L}\p{M}]$/u.test(before) && !unspaced.test([...after][0]! + [...before].at(-1)!) && !escapeEnd.test(before)
}

/**
 * Where the passage stands in the text, also where two places overlap: each character of both is read a few times at most
 * (Knuth, Morris and Pratt), while `indexOf` can read the passage again at each character of the text.
 */
function* placesOf(text: string, passage: string): Generator<number, undefined> {
  if (passage.length > text.length) return
  // For each count of characters, how many of them at the end, not all, are also the beginning of the passage.
  const again = new Uint32Array(passage.length + 1)
  for (let i = 1, same = 0; i < passage.length; i++) {
    while (same && passage.charCodeAt(i) !== passage.charCodeAt(same)) same = again[same]!
    if (passage.charCodeAt(i) === passage.charCodeAt(same)) same++
    again[i + 1] = same
  }
  // `indexOf` is fast, and short words keep it in line with the text.
  const head = passage.slice(0, 16)
  let i = 0
  for (let same = 0; ; same = again[same]!) {
    if (!same) {
      const next = text.indexOf(head, i)
      if (next < 0) return
      same = head.length
      i = next + same
    }
    while (same < passage.length && i < text.length && text.charCodeAt(i) === passage.charCodeAt(same)) {
      i++
      same++
    }
    if (same === passage.length) yield i - same
    else if (i === text.length) return
  }
}

/** What one check may search: 160 walks over a page of the largest size. A place looked at costs as much as 2,000 characters and the passage. */
const searchLimit = 160 * pageSizeLimit
/**
 * Whether the text says the passage: with whole words and numbers at its edges, and with no digits side by side that a
 * line break, a tab, a pipe or a tag that formats words parts in the text. Undefined when `search` has nothing left before that is known. `closedIn` are
 * texts with the `flat` of this one, in each of which `closing` must stand behind the passage.
 */
function says(text: Normal, passage: Normal, search: { left: number }, sides = sidesIn(text.whole), closedIn: Normal[] = []): boolean | undefined {
  const { flat } = passage
  const found = placesOf(text.flat, flat)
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
    for (; parted[low]! < from + flat.length; low++) {
      const n = parted[low]! - from
      // A sign of Markdown between them, such as that of bold, parts nothing.
      if (!/[\s|[\]]/.test(passage.whole.slice(own[n - 1]! + 1, own[n]))) return true
    }
    return false
  }
  while (search.left > 0) {
    const next = found.next().value ?? -1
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

const excerpt = (words: string) => words.replace(/\s+/g, ' ').trim().slice(0, 200)

/** What a page of at most 300 characters says when a script has to make its text. */
const needsJavaScript =
  /\b(?:enable|activate|allow|turn on|requires?|needs?) (?:JavaScript|JS)\b|\b(?:JavaScript|JS) (?:is|must be|has to be|needs to be) (?:currently )?(?:disabled|enabled|not enabled|required|turned off|turned on)\b/i

/** A page text without the marks of its reader. */
const unmarked = (text: string) => text.replace(/[\u200b\u206a]|\ud800\n|\n?\ud800$/g, '')

/** Whether all that an HTML page shows is its title, which it does without a `body` tag, beside a script. */
function onlyTitle(body: string, words: string): boolean {
  if (!/<script[\s>]/i.test(body)) return false
  const title = /<title(?:\s[^<>]*)?>[^<]*<\/title/i.exec(body.slice(0, 64 * 1024))?.[0]
  return title !== undefined && unmarked(pageText(`${title}>`).text).replace(/\s+/g, ' ') === words
}

const jsonType = /^(?:application\/(?:[\w.+-]+\+)?|text\/)json$/
const xmlType = /^text\/(?:[\w.+-]+\+)?xml$/
const decoders = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }

/** The service that gives programs the papers of PubMed Central. It allows three requests a second without a key. */
const paperService = 'eutils.ncbi.nlm.nih.gov'
/** Milliseconds from one request to the next. More than a third of a second, as one can take longer to arrive than the next. */
const paperPause = 400
let nextPaper = 0
/** Waits until a request may go to the service. Every check of the process shares the turns; a wait that `signal` ends takes none. */
async function paperTurn(signal: AbortSignal): Promise<void> {
  for (let wait: number; (wait = nextPaper - performance.now()) > 0; ) await sleep(wait, undefined, { signal })
  nextPaper = performance.now() + paperPause
}
/** The number of the paper whose page in PubMed Central the address is. */
function paperNumber({ hostname, pathname }: URL): string | undefined {
  const folder = { 'pmc.ncbi.nlm.nih.gov': '', 'www.ncbi.nlm.nih.gov': '/pmc' }[hostname]
  const [, before, number] = /^(.*)\/articles\/PMC(\d+)\/?$/.exec(pathname) ?? []
  return before === folder ? number : undefined
}

/** What one request gives: the bytes of a text or a PDF, decoded, or where a redirect leads. */
type Answer = { status: number; contentType: string; type: string; bytes: Buffer } | { location: string } | { reason: string }

async function download(url: URL, signal: AbortSignal, resolve: ResolveAddress): Promise<Answer> {
  signal.throwIfAborted()
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { reason: 'unsupported scheme' }
  if (url.username || url.password) return { reason: 'credentials in address' }
  const pinned = await abortable(resolve(url.hostname), signal)
  const family = isIP(pinned)
  if (url.hostname.replace(/\.$/, '') === paperService) await paperTurn(signal)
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
      const location = response.headers.location
      return typeof location === 'string' ? { location } : { reason: 'redirect without address' }
    }
    if (response.statusCode < 200 || response.statusCode >= 300) return { reason: `HTTP ${response.statusCode}` }
    // A repeated header arrives as one value, its values joined by commas; the first governs.
    const contentType = String(response.headers['content-type'] ?? '').match(/^(?:"(?:\\.|[^"\\])*"?|[^,"])*/)![0]
    const type = contentType.split(';')[0]!.trim().toLowerCase()
    if (!(type === 'application/pdf' || jsonType.test(type) || type.startsWith('text/'))) return { reason: 'not text' }
    // Some servers send one of the three encodings although none was asked for.
    const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase()
    const encoded = encoding !== '' && encoding !== 'identity'
    if (encoded && !Object.hasOwn(decoders, encoding)) return { reason: 'encoded body' }
    const decoder = encoded ? decoders[encoding as keyof typeof decoders]() : undefined
    if (decoder) {
      // Bytes behind the end of the text keep the body open after the last read. Its end then fails the decoder, and without a listener the Host.
      decoder.on('error', () => {})
      response.body.on('error', (error) => decoder.destroy(error))
      response.body.pipe(decoder)
    }
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const chunk of decoder ?? response.body) {
        size += chunk.length
        if (size > pageSizeLimit) return { reason: 'page too large' }
        chunks.push(Buffer.from(chunk))
      }
    } catch (error) {
      if (!decoder || response.body.errored) throw error
      return { reason: 'encoded body' }
    }
    return { status: response.statusCode, contentType, type, bytes: Buffer.concat(chunks) }
  } finally {
    await agent.destroy()
  }
}

/** The paper as the service gives it. When it gives none with a body text, the browser check of the page stays the reason, unless the paper is too large. */
async function openPaper(number: string, signal: AbortSignal, attempt: AbortSignal, resolve: ResolveAddress): Promise<Page> {
  const refused = { reason: 'browser check' }
  let answer: Answer
  try {
    answer = await download(new URL(`https://${paperService}/entrez/eutils/efetch.fcgi?db=pmc&id=${number}`), signal, resolve)
  } catch (error) {
    if (signal.aborted) throw error
    return refused
  }
  if ('reason' in answer && answer.reason === 'page too large') return answer
  if (!('bytes' in answer) || !xmlType.test(answer.type)) return refused
  const body = decodePage(answer.bytes, answer.contentType, false)
  const text = await readBounded('paperText', body, attempt)
  attempt.throwIfAborted()
  if (text === undefined) return { reason: 'page too complex' }
  return text ? { body: servedBody(body), text, partial: 'words not in the text that PubMed Central gives to programs' } : refused
}

export async function openPage(address: string, attempt: AbortSignal, resolve: ResolveAddress = publicAddress, attemptId?: string): Promise<Page> {
  const timeout = AbortSignal.timeout(pageTimeLimit)
  const signal = AbortSignal.any([attempt, timeout])
  try {
    let url = new URL(address)
    const { pathname } = url
    let redirects = 0
    let answer = await download(url, signal, resolve)
    for (; 'location' in answer; redirects++) {
      if (redirects >= 5) return { reason: 'too many redirects' }
      url = new URL(answer.location, url)
      answer = await download(url, signal, resolve)
    }
    if ('reason' in answer) return answer
    const { status, contentType, type, bytes } = answer
    const place = url.origin + url.pathname
    const moved = redirects && place !== address ? { movedTo: place } : {}
    if (type === 'application/pdf') {
      const read = await pdfText(bytes, { signal: attempt, seconds: pageTimeLimit / 1000, characters: pageSizeLimit, attempt: attemptId })
      attempt.throwIfAborted()
      return 'text' in read ? { body: '', text: read.text, partial: 'words not in the text of the PDF', ...moved } : read
    }
    const body = decodePage(bytes, contentType, type === 'text/html')
    const read = type === 'text/html' ? await readBounded('pageText', body, attempt) : undefined
    const text = type === 'text/html' ? read?.text : xmlType.test(type) ? await readBounded('xmlText', body, attempt) : plainText(body)
    const strings = jsonType.test(type) ? await readBounded('jsonStrings', body, attempt) : ''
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
    ) {
      const number = paperNumber(url)
      return number === undefined ? { reason: 'browser check' } : await openPaper(number, signal, attempt, resolve)
    }
    const partial =
      status === 202
        ? 'HTTP 202'
        : strings === undefined
          ? 'page too complex'
          : !shown || (words !== undefined && onlyTitle(body, words))
            ? 'no page text'
            : words !== undefined && (needsJavaScript.test(words) || (read!.script && !read!.words))
              ? 'needs JavaScript'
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
  // Of a page, the passages it does not hold, each with whether the search came to its end; its text is not kept.
  const pages = new Map<string, { reason: string } | ReturnType<typeof compare>>()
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
    const absent = new Map<Quotation, Map<number, boolean>>()
    // What is missing in all of the page as served is looked for in its strings, so that this takes no bound from a passage of this page that is there.
    for (const strings of decoded ? [undefined, decoded] : [undefined])
      for (const quotation of quotations.slice(0, 40))
        if (quotation.address === address) {
          const missed = absent.get(quotation) ?? new Map<number, boolean>()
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
            missed.set(i, !bounded)
          })
        }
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
      const unproven = page.partial ?? ([...absences.values()].includes(false) ? 'search limit' : undefined)
      const proven = page.partial === undefined && [...absences.values()].includes(true)
      for (const [i, passage] of passages.entries()) {
        const label = `[${input.step}:${start + i}]`
        if (!absences.has(i)) details.push(`- found: ${label} "${excerpt(passage).slice(0, 80)}"`)
        else if (page.partial !== undefined || !absences.get(i)) miss(quotation, i)
        else {
          miss(quotation, i)
          const absent = `${label} "${excerpt(passage)}" at ${address}${page.movedTo === undefined ? '' : ` (redirected to ${page.movedTo})`}`
          first ??= absent
          details.push(`- not found: ${absent}`)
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
  return { quotations: quotationsAt(at < 0 ? text : text.slice(0, at), version), found }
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
      if (words.length) items.push({ name: ownWords, passage: foundAs({ ...quotationsOf(linesOf(words.join('\n')))[0]!, address }, 0) })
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
