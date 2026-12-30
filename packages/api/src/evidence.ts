/** What a program reads of a review: its fixed last line, and the short part above it. The one reader of both. And which Work a branch names. */

/** How the ID of the Work begins whose branch this is, as the Host names one; undefined for any other branch. */
export function workNamed(branch: string): string | undefined {
  const [, whole, digits] = /^system\/(w-[0-9a-f]+)$|-w([0-9a-f]{8})$/.exec(branch) ?? []
  return whole ?? (digits && `w-${digits}`)
}

const KIND = '(?:credentials|permissions|merge-rule|check|ci|dependency)'
const LINE = new RegExp(`^(\`?)Merge evidence: important=(\\d{1,9}); tests-weakened=(\\d{1,9}); always-asked=(none|${KIND}(?:, ${KIND})*)\\1$`)

export interface Evidence {
  important: number
  weakened: number
  kinds: string
}

/** The line above the short part of a review: from there to the last line it has one line for each finding, or `- none`. */
const SHORT = 'Short findings:'

/** The short part at the end of these lines: its findings, and whether every line of it has its form. */
function shortPart(lines: readonly string[]): { important: string[]; minor: number; whole: boolean } {
  const at = lines.lastIndexOf(SHORT)
  const part = at === -1 ? [] : lines.slice(at + 1).filter((line) => line.trim())
  const entries = part.map((line) => /^- (important|minor): (.*\S)/.exec(line))
  return {
    important: entries.flatMap((entry) => (entry?.[1] === 'important' ? [entry[2]!] : [])),
    minor: entries.filter((entry) => entry?.[1] === 'minor').length,
    whole: part.length > 0 && (entries.every(Boolean) || (part.length === 1 && part[0]!.trimEnd() === '- none')),
  }
}

/** The last line a `review` Worker writes, as it stands, and the short part above it; its form is in the instructions of the Workflow. No `line` for a text that does not end with it. */
export function partsOf(text: string): { line?: Evidence; short: ReturnType<typeof shortPart> } {
  const lines = text.trimEnd().split(/\r?\n/)
  const found = LINE.exec(lines.at(-1)!)
  if (!found) return { short: shortPart(lines) }
  return { line: { important: Number(found[2]), weakened: Number(found[3]), kinds: found[4]! }, short: shortPart(lines.slice(0, -1)) }
}

/** What a review found: its last line, with every important finding that its short part names. Undefined for a text that does not end with the line. */
export function evidenceOf(text: string): Evidence | undefined {
  const { line, short } = partsOf(text)
  return line && { ...line, important: Math.max(line.important, short.important.length) }
}
