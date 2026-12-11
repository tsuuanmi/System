/**
 * The decoder of a stored `plan` output in Item-line form, for `plan-items-criteria@1` Artifacts pinned `status-lines` before
 * Item files were the only proposal. It reads one immutable planning output (a file Artifact), never a repository `STATUS.md`,
 * and handles no new criteria. A stored record stays readable for as long as it is stored, so there is no N-1 expiry here.
 */

type Line = { id: string; after: string[]; released: string[]; intent?: string }

const ITEM_ID = /^[a-z][a-z0-9-]*-[0-9]+$/
const MARKER = /^(.*?)\s*\((after|released|intent|workflow|branch):\s*([^)]*)\)$/
const INTENT_PREFIX = /^[0-9a-f]{12}$/
const WORKFLOW_NAME = /^[a-z0-9][a-z0-9-]*$/
/** The Batch branch pattern of the default prefix `m/`, as the lines were checked when they were pinned. */
const BATCH = /^m\/[a-z0-9][a-z0-9-]*$/

const ids = (list: string): string[] => [
  ...new Set(
    list
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  ),
]

function cycles(items: readonly Line[]): string[][] {
  const by = new Map(items.map((i) => [i.id, i]))
  const found: string[][] = []
  const seen = new Set<string>()
  const walk = (id: string, path: string[]): void => {
    const at = path.indexOf(id)
    if (at >= 0) {
      found.push([...path.slice(at), id])
      return
    }
    if (seen.has(id)) return
    seen.add(id)
    const item = by.get(id)
    for (const next of item ? [...new Set([...item.after, ...item.released])] : []) if (by.has(next)) walk(next, [...path, id])
  }
  for (const item of items) walk(item.id, [])
  return found
}

function parseLine(line: string, here: string, items: Line[], problems: string[]): void {
  const m = /^[-*] \[([ xX])\] (\S+)(?:\s+(.*))?$/.exec(line)
  if (!m) {
    problems.push(
      /^[-*] \[/.test(line) ? `${here}: not an Item line: the box is [ ] or [x], then an ID and a title` : `${here}: not an Item line (- [ ] <id> <title>)`,
    )
    return
  }
  const id = m[2]!
  if (!ITEM_ID.test(id)) {
    problems.push(`${here}: ${id} is not an Item ID (lower case, ending in -<number>, such as df-3)`)
    return
  }
  if (items.some((i) => i.id === id)) {
    problems.push(`${here}: Item ${id} is listed already`)
    return
  }
  let title = m[3]?.trim() ?? ''
  const seen = new Map<string, string>()
  for (let marker = MARKER.exec(title); marker; marker = MARKER.exec(title)) {
    title = marker[1]!.trim()
    if (seen.has(marker[2]!)) problems.push(`${here}: Item ${id} has more than one (${marker[2]}: ) marker`)
    else seen.set(marker[2]!, marker[3]!)
  }
  const afterList = seen.get('after')
  const releasedList = seen.get('released')
  const after = afterList === undefined ? [] : ids(afterList)
  const released = releasedList === undefined ? [] : ids(releasedList)
  const intent = seen.get('intent')?.trim()
  const workflow = seen.get('workflow')?.trim()
  const branch = seen.get('branch')?.trim()
  if (afterList !== undefined && !after.length) problems.push(`${here}: Item ${id} has an empty (after: ) list`)
  if (releasedList !== undefined && !released.length) problems.push(`${here}: Item ${id} has an empty (released: ) list`)
  if (intent !== undefined && !INTENT_PREFIX.test(intent))
    problems.push(`${here}: Item ${id} has (intent: ${intent}): expected the first 12 lower-case hex characters of an intent@1 Artifact ID`)
  if (workflow !== undefined && !WORKFLOW_NAME.test(workflow))
    problems.push(`${here}: Item ${id} has (workflow: ${workflow}): expected a Workflow name without .yaml`)
  if (branch !== undefined && !BATCH.test(branch))
    problems.push(`${here}: Item ${id} has (branch: ${branch}): expected m/<name> (lower case letters, digits and -)`)
  items.push({ id, after, released, ...(intent && INTENT_PREFIX.test(intent) ? { intent } : {}) })
  if (!title) problems.push(`${here}: Item ${id} has no title`)
}

/** Decode a stored Item-line planning output: every non-empty line is an Item line, with no duplicate IDs and no dependency cycles. */
export function decodePinnedItemLines(text: string): { items: Line[]; problems: string[] } {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const items: Line[] = []
  const problems: string[] = []
  for (const [n, raw] of lines.entries()) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    const here = `line ${n + 1}`
    if (!/^[-*]\s/.test(line)) {
      problems.push(`${here}: not an Item line (- [ ] <id> <title>)`)
      continue
    }
    parseLine(line, here, items, problems)
  }
  for (const cycle of cycles(items)) problems.push(`cycle: ${cycle.join(' -> ')}`)
  if (!items.length && !problems.length) problems.push('no Items proposed')
  return { items, problems }
}
