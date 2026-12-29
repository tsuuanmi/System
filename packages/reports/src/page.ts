/** The part of a file that belongs to the command: between two markers, one marked part for each Question. */
import { createHash } from 'node:crypto'

/** What a file holds: the command's part by Question, the Works whose results the repository was given, and where the part is. */
export interface Held {
  parts: Map<string, { work: string; text: string }>
  works: Set<string>
  region?: { start: number; end: number }
}

/** A line that reads as a marker, also one a person indented or left half written: such a line is never passed over. */
const marker = /^[ \t]*<!--[ \t]*\/?system:(?:results?|written)\b.*$/gm

/** A line that opens a fenced block, at the top or as the start of a list item. */
const fence = /^( {0,3}(?:(?:[-+*]|\d{1,9}[.)]) {1,4})?)(`{3,}(?=[^`]*$)|~{3,})/

/**
 * The line that closes the fenced block Markdown is inside where this text ends, or nothing when it is in none. A fence in
 * an HTML comment is none, and a list item's ends with the item.
 */
function fenced(text: string): string | undefined {
  let block: { mark: string; indent: number } | undefined
  let comment = false
  /** Where the text of the present list item begins, the outermost of nested ones, or 0 outside one. A line further left ends the item after an empty line. */
  let item = 0
  let empty = true
  for (const line of text.split(/\r\n?|\n/)) {
    const blank = !line.trim()
    if (comment) {
      comment = !line.includes('-->')
      continue
    }
    if (block && !blank && line.search(/\S/) < block.indent) block = undefined
    if (block) {
      const close = /^ *(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (close?.startsWith(block.mark) && line.search(/\S/) <= block.indent + 3) block = undefined
      continue
    }
    if (!blank && empty && line.search(/\S/) < item) item = 0
    empty = blank
    const start = /^( {0,3})(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/.exec(line)
    if (start && (!item || start[1]!.length < item)) item = start[0].length
    const [, before, mark] = fence.exec(line) ?? []
    if (mark) block = { mark, indent: before!.length >= item ? item : 0 }
    else comment = /^ {0,3}<!--/.test(line) && !line.includes('-->')
  }
  return block && ' '.repeat(block.indent) + block.mark
}

/** The command's part of a file. Markers that are not exactly one whole part are refused: what they enclose could be a person's. */
export function read(file = ''): Held {
  const parts: Held['parts'] = new Map()
  const works = new Set<string>()
  const lines = [...file.matchAll(marker)].map(({ 0: line, index }) => ({ text: line.trimEnd(), start: index, end: index + line.length }))
  if (!lines.length) {
    // A part added at the end of an open fence would be read as an example.
    if (fenced(file) !== undefined) throw new Error('ends inside a fenced block, so it is left as it is')
    return { parts, works }
  }
  const spoilt = new Error('has system markers that are not one whole part, so it is left as it is')
  const [first, last] = [lines.shift()!, lines.pop()]
  const word = /^<!-- system:results (\w+) -->$/.exec(first.text)?.[1]
  // Markers in a fenced block are a person's example. Only the text before the part counts: a result may leave a fence open.
  if (!word || last?.text !== `<!-- /system:results ${word} -->` || fenced(file.slice(0, first.start)) !== undefined) throw spoilt
  const written = /^<!-- system:written ([\w -]+) -->$/.exec(lines[0]?.text ?? '')
  if (written) {
    lines.shift()
    for (const work of written[1]!.split(' ')) works.add(work)
  }
  while (lines.length) {
    const [open, close] = lines.splice(0, 2)
    const [, question, work] = /^<!-- system:result ([a-z0-9-]+) ([\w-]+) -->$/.exec(open!.text) ?? []
    if (!question || !work || close?.text !== `<!-- /system:result ${work} -->`) throw spoilt
    parts.set(question, { work, text: file.slice(open!.start, close.end) })
    works.add(work)
  }
  return { parts, works, region: { start: first.start, end: last.end } }
}

/** Every word on a marker line, the Works among them. For a file that is only looked at, so its markers need not be whole. */
export const named = (file = ''): Set<string> => new Set([...file.matchAll(marker)].flatMap(([line]) => line.match(/[\w-]+/g) ?? []))

/** One Question's part. A line of it that would read as a marker gets a backslash before its `<`, and a fence it leaves open is closed. */
export function partOf(question: string, work: string, title: string, day: string, result: string): { work: string; text: string } {
  const body = `## ${title}\n\n${day}, Work \`${work}\`\n\n${result}${result.endsWith('\n') ? '' : '\n'}`.replace(marker, (line) => line.replace('<', '\\<'))
  const close = fenced(body)
  return { work, text: `<!-- system:result ${question} ${work} -->\n${body}${close === undefined ? '' : `${close}\n`}<!-- /system:result ${work} -->` }
}

/** The day that one Question's part gives, or nothing where a person took the line away. */
export const dayIn = ({ work, text }: { work: string; text: string }): string | undefined =>
  new RegExp(`^(\\d{4}-\\d{2}-\\d{2}), Work \`${work}\`$`, 'm').exec(text)?.[1]

/** The file with the command's part replaced, or added at the end where it has none. Every other character stays. */
export function place(file: string | undefined, heading: string, parts: Held['parts'], works?: Set<string>): string {
  const own =
    [
      ...(works ? [`<!-- system:written ${[...works].sort().join(' ')} -->`] : []),
      ...[...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, one]) => one.text),
    ].join('\n\n') + '\n'
  const word = createHash('sha256').update(own).digest('hex').slice(0, 12)
  const marked = `<!-- system:results ${word} -->\n${own}<!-- /system:results ${word} -->`
  const before = file ?? `# ${heading}\n`
  const { region } = read(before)
  if (region) return before.slice(0, region.start) + marked + before.slice(region.end)
  return `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}\n${marked}\n`
}
