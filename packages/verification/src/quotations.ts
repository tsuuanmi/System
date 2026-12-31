/** The one reader of the quotations of a text: its code fences, its `>` lines and their `Source:` addresses. It opens nothing. */

export interface Quotation {
  passages: string[]
  plainPassages?: string[]
  address?: string
}
/** `start` is its first line, `end` the line after its last one or after its `Source:` line. */
export interface Written extends Quotation {
  runs: string[][]
  start: number
  end: number
}

/** The line of a citation check that says of every passage it misses that an earlier check found it. */
export const FOUND_EARLIER = 'The passages not found or not opened here were found by an earlier citation check of this Work.'

/** Stands before each line in a code fence, so that nothing takes it for a quotation, its source or a statement. */
export const code = '\0'
/** What opens a fence, also in a list item, and what closes one. `(?!~)` keeps a line that `.` does not match to its end from being read again for each `~`. */
const fence = /^\s*(?:(?:[-*+]|[0-9]+[.)])\s+)*(?:(`{3,})[^`]*|(~{3,})(?!~).*)$/
const fenceEnd = /^\s*(`{3,}|~{3,})\s*$/

const opensQuotation = /^\s*(?:(?:[-*+]|[0-9]+[.)])\s+)*>/
/**
 * Whether the lines from `start` up to `end` hold a quotation line, also in a list item, with a `Source:` address below
 * its paragraph, at most one blank line between.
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
 * closes is none. Unless `all`, one that holds a quotation with its address is not marked, and one around the whole text goes.
 */
export function linesOf(text: string, all = false): string[] {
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
    if (!all && i === first && end === last) return linesOf(lines.slice(i + 1, end).join('\n'))
    if (!all && holdsSourced(lines, i + 1, end)) i = end
    else
      while (i < end) {
        i++
        lines[i] = code + lines[i]
      }
  }
  return lines
}

/** A link, or what is no link from a `[` to the next `]` or the end: it is read over at once, not again from each `[` in it. */
const link = /\[([^\]]*)(?:\](\((?:[^()]|\([^()]*\))*\))?|$)/g

/** The address without what it ends in of closing marks and of closing brackets that it does not open. */
function trimmedAddress(address: string): string {
  let unopened = 0
  for (const sign of address) unopened += sign === ')' ? 1 : sign === '(' ? -1 : 0
  let end = address.length
  for (; ; end--) {
    const last = address[end - 1]!
    if (last === ')' && unopened > 0) unopened--
    else if (!'.,;:!?'.includes(last)) return address.slice(0, end)
  }
}

export function quotationsOf(written: string[]): Written[] {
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
    for (let p = 0; p < plainPassages.length; p++) plainPassages[p] = plainPassages[p]!.replace(link, (all, words, target) => (target ? words : all))
    let source = i
    if (lines[source]?.trim() === '') source++
    const line = lines[source]
    const cited = line?.startsWith('Source:') ? line.match(/https?:\/\/[^\s<>\[\]"]+/)?.[0] : undefined
    const address = cited && trimmedAddress(cited)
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

/** The quotations of a text as the citation check of this version numbers their passages: one below 6 numbers what a code fence holds too. */
export const quotationsAt = (text: string, version: number): Written[] => quotationsOf(version < 6 ? text.split(/\r?\n/) : linesOf(text))

/** The quotations of a text as the citation check reads them. */
export function readQuotations(text: string): Quotation[] {
  return quotationsOf(linesOf(text)).map(({ runs: _runs, start: _start, end: _end, ...quotation }) => quotation)
}
