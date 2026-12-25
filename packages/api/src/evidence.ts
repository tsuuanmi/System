/** What a program reads of a review: its fixed last line. The one reader of it. */

const KIND = '(?:credentials|permissions|merge-rule|check|ci|dependency)'
const LINE = new RegExp(`^(\`?)Merge evidence: important=(\\d{1,9}); tests-weakened=(\\d{1,9}); always-asked=(none|${KIND}(?:, ${KIND})*)\\1$`)

export interface Evidence { important: number; weakened: number; kinds: string }

/** The last line a `review` Worker writes; its form is in the instructions of the Workflow. Undefined for a text that does not end with it. */
export function evidenceOf(text: string): Evidence | undefined {
  const found = LINE.exec(text.trimEnd().split('\n').at(-1)!)
  return found ? { important: Number(found[2]), weakened: Number(found[3]), kinds: found[4]! } : undefined
}
