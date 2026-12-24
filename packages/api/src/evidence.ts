/** What a program reads of a review: its fixed last line, and the names of its important findings. The one reader of both. */

const KIND = '(?:credentials|permissions|check|dependency)'
const LINE = new RegExp(`^(\`?)Merge evidence: important=(\\d+); tests-weakened=(\\d+); always-asked=(none|${KIND}(?:, ${KIND})*)\\1$`)

export interface Evidence { important: number; weakened: number; kinds: string }

/** The last line a `review` Worker writes; its form is in the instructions of the Workflow. Undefined for a text that does not end with it. */
export function evidenceOf(text: string): Evidence | undefined {
  const found = LINE.exec(text.trimEnd().split('\n').at(-1)!)
  return found ? { important: Number(found[2]), weakened: Number(found[3]), kinds: found[4]! } : undefined
}

const NAMED = /^[\s>*#_-]*important \d+[:.]([^\n]+)$/gim
/** The most names, and the most characters of one: a reader opens the review for the rest. */
const NAMES = 10
const NAME = 160

/** The important findings by the line that begins each, as the Workflow asks for it: `Important <n>: <the finding>`. A finding written otherwise is only counted by the last line. */
export function importantOf(text: string): string[] {
  return [...text.matchAll(NAMED)].map(([, name]) => name!.replace(/\s+/g, ' ').replace(/^[ *_]+|[ *_]+$/g, '')).filter(Boolean).slice(0, NAMES)
    .map((name) => (name.length > NAME ? `${name.slice(0, NAME - 1)}…` : name))
}
