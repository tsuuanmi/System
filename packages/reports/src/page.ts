/** The part of a file that belongs to the command: between two markers, one marked part for each Question. */
import { createHash } from 'node:crypto'

/** What a file holds: the command's part by Question, and the Works whose results the repository was given. */
export interface Held {
  parts: Map<string, { work: string; text: string }>
  works: Set<string>
}

// Each closing marker repeats the word of its opening one, so a result that holds a marker of its own closes nothing.
const region = /^<!-- system:results (\w+) -->[ \t\r]*\n([\s\S]*?)^<!-- \/system:results \1 -->[ \t\r]*$/m
const part = /^<!-- system:result ([a-z0-9-]+) ([\w-]+) -->[ \t\r]*\n[\s\S]*?^<!-- \/system:result \2 -->[ \t\r]*$/gm
const written = /^<!-- system:written ([\w -]+) -->/m

export function read(file = ''): Held {
  const own = region.exec(file)?.[2] ?? ''
  const parts: Held['parts'] = new Map()
  for (const [text, question, work] of own.matchAll(part)) parts.set(question!, { work: work!, text })
  const listed = written.exec(own.replace(part, ''))?.[1]?.split(' ') ?? []
  return { parts, works: new Set([...listed, ...[...parts.values()].map(one => one.work)]) }
}

export function partOf(question: string, work: string, title: string, day: string, result: string): { work: string; text: string } {
  return { work, text: `<!-- system:result ${question} ${work} -->\n## ${title}\n\n${day}, Work \`${work}\`\n\n${result}${result.endsWith('\n') ? '' : '\n'}<!-- /system:result ${work} -->` }
}

/** The file with the command's part replaced, or added at the end where it has none. Every other character stays. */
export function place(file: string | undefined, heading: string, parts: Held['parts'], works?: Set<string>): string {
  const own = [
    ...(works ? [`<!-- system:written ${[...works].sort().join(' ')} -->`] : []),
    ...[...parts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, one]) => one.text),
  ].join('\n\n') + '\n'
  const word = createHash('sha256').update(own).digest('hex').slice(0, 12)
  const marked = `<!-- system:results ${word} -->\n${own}<!-- /system:results ${word} -->`
  const before = file ?? `# ${heading}\n`
  const found = region.exec(before)
  if (found) return before.slice(0, found.index) + marked + before.slice(found.index + found[0].length)
  return `${before}${before === '' || before.endsWith('\n') ? '' : '\n'}\n${marked}\n`
}
