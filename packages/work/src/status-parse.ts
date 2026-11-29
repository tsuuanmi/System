/**
 * Reading a `STATUS.md` (Item df-3, cm-4): no imports, so a check can run it before anything is installed
 * (`tools/check-status.ts`).
 */

/** An Item's ID in a repository's STATUS.md, such as `df-3` or `dna-13`. */
export const ITEM_ID = /^[a-z][a-z0-9-]*-[0-9]+$/

export interface Item {
  id: string
  /** Without the `(after: ...)`, `(intent: ...)`, `(workflow: ...)` and `(branch: ...)` markers. */
  title: string
  done: boolean
  /** The IDs of the Items this one comes after, from `(after: id, id)` at the end of its line; absent when it has none. */
  after?: string[]
  /** The first 12 hex characters of the `intent@1` Artifact ID the Item carries out, from `(intent: <12 hex>)` at the end of its line; absent when it has none. */
  intent?: string
  /** The Workflow name (without `.yaml`) from `(workflow: <name>)` at the end of its line; absent when it has none. */
  workflow?: string
  /** The milestone branch (`m/<name>`) the Item's Work takes its base from and merges into instead of `dev`, from `(branch: m/<name>)` at the end of its line; absent when it has none. Kept as written even when it is not `m/<name>`: `task.new` refuses that. */
  branch?: string
}

/** The branch names a Work may merge into besides `dev`: a milestone branch. */
export const MILESTONE_BRANCH = /^m\/[a-z0-9][a-z0-9-]*$/

export interface ParsedStatus {
  aim: string[]
  items: Item[]
  /** One line for each malformed line: `line N: why`; the Item dependencies add `cycle: a -> b -> a`. */
  problems: string[]
}

/** `STATUS.md` is about this long at most; details go elsewhere, as links. */
const MAX_LINES = 100
const MAX_AIM = 3
/** Markers end the Item line, each at most once and in any order: `(after: cm-1, cm-3)`, `(intent: 0123456789ab)`, `(workflow: develop)`, `(branch: m/demo)`. Without the colon it is title text. */
const MARKER = /^(.*?)\s*\((after|intent|workflow|branch):\s*([^)]*)\)$/
const INTENT_PREFIX = /^[0-9a-f]{12}$/
const WORKFLOW_NAME = /^[a-z0-9][a-z0-9-]*$/

/** The cycles of the `after` relation (each once, as `a -> b -> a`), found from the Items in file order. */
function cycles(items: Item[]): string[][] {
  const by = new Map(items.map((i) => [i.id, i]))
  const found: string[][] = []
  const seen = new Set<string>()
  const walk = (id: string, path: string[]): void => {
    const at = path.indexOf(id)
    if (at >= 0) { found.push([...path.slice(at), id]); return }
    if (seen.has(id)) return
    seen.add(id)
    for (const next of by.get(id)?.after ?? []) if (by.has(next)) walk(next, [...path, id])
  }
  for (const item of items) walk(item.id, [])
  return found
}

/** The IDs of Items that come after themselves, directly or through others. */
function cyclic(items: Item[]): Set<string> {
  const by = new Map(items.map((i) => [i.id, i]))
  const result = new Set<string>()
  for (const item of items) {
    const seen = new Set<string>()
    const stack = [...item.after ?? []]
    while (stack.length) {
      const id = stack.pop()!
      if (id === item.id) { result.add(id); break }
      if (!seen.has(id)) { seen.add(id); stack.push(...by.get(id)?.after ?? []) }
    }
  }
  return result
}

/**
 * Why an Item that is not done is Blocked, or undefined when it is Ready: `cycle`, or the IDs of the Items it comes after
 * that are not done (an ID with no line is never done). `done` says which listed Items are done.
 */
export function blockedBy(items: Item[], item: Item, done: (id: string) => boolean): 'cycle' | string[] | undefined {
  if (!item.after?.length) return undefined
  if (cyclic(items).has(item.id)) return 'cycle'
  const open = item.after.filter((id) => !done(id))
  return open.length ? open : undefined
}

/** The text a Blocked Item's state carries: `blocked: cycle` or `blocked by cm-1, cm-3`. */
export const blockedText = (why: 'cycle' | string[]): string => (why === 'cycle' ? 'blocked: cycle' : `blocked by ${why.join(', ')}`)

/**
 * Read a `STATUS.md` leniently: what is well-formed is used, and each line that is not gets a reason. With `strict`, any
 * problem (a bad line, a duplicate ID, an unknown ID after `after:`, a cycle) throws, naming all of them.
 */
export function parseStatus(text: string, options: { strict?: boolean } = {}): ParsedStatus {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const aim: string[] = []
  const items: Item[] = []
  const at = new Map<string, number>()
  const problems: string[] = []
  let inAim = false
  for (const [n, raw] of lines.entries()) {
    const line = raw.trimEnd()
    const here = `line ${n + 1}`
    const heading = /^Aim:\s*(.*)$/.exec(line)
    if (heading && !aim.length) {
      inAim = true
      if (heading[1]) aim.push(heading[1])
      continue
    }
    if (inAim && line && !/^[#*-]/.test(line)) {
      aim.push(line.trim())
      continue
    }
    inAim = false
    if (!/^[-*]\s/.test(line)) continue
    const item = /^[-*] \[([ xX])\] (\S+)(?:\s+(.*))?$/.exec(line)
    if (!item) {
      problems.push(/^[-*] \[/.test(line) ? `${here}: not an Item line: the box is [ ] or [x], then an ID and a title` : `${here}: not an Item line (- [ ] <id> <title>)`)
    } else if (!ITEM_ID.test(item[2]!)) {
      problems.push(`${here}: ${item[2]} is not an Item ID (lower case, ending in -<number>, such as df-3)`)
    } else if (items.some((i) => i.id === item[2])) {
      problems.push(`${here}: Item ${item[2]} is listed already`)
    } else {
      let title = item[3]?.trim() ?? ''
      const seen = new Map<string, string>()
      for (let marker = MARKER.exec(title); marker; marker = MARKER.exec(title)) {
        title = marker[1]!.trim()
        if (seen.has(marker[2]!)) problems.push(`${here}: Item ${item[2]} has more than one (${marker[2]}: ) marker`)
        else seen.set(marker[2]!, marker[3]!)
      }
      const list = seen.get('after')
      const after = list === undefined ? [] : [...new Set(list.split(',').map((id) => id.trim()).filter(Boolean))]
      const intent = seen.get('intent')?.trim()
      const workflow = seen.get('workflow')?.trim()
      const branch = seen.get('branch')?.trim()
      if (list !== undefined && !after.length) problems.push(`${here}: Item ${item[2]} has an empty (after: ) list`)
      if (intent !== undefined && !INTENT_PREFIX.test(intent)) problems.push(`${here}: Item ${item[2]} has (intent: ${intent}): expected the first 12 lower-case hex characters of an intent@1 Artifact ID`)
      if (workflow !== undefined && !WORKFLOW_NAME.test(workflow)) problems.push(`${here}: Item ${item[2]} has (workflow: ${workflow}): expected a Workflow name without .yaml`)
      if (branch !== undefined && !MILESTONE_BRANCH.test(branch)) problems.push(`${here}: Item ${item[2]} has (branch: ${branch}): expected m/<name> (lower case letters, digits and -)`)
      items.push({ id: item[2]!, title, done: item[1] !== ' ', ...(after.length ? { after } : {}), ...(intent && INTENT_PREFIX.test(intent) ? { intent } : {}), ...(workflow && WORKFLOW_NAME.test(workflow) ? { workflow } : {}), ...(branch ? { branch } : {}) })
      at.set(item[2]!, n + 1)
      if (!title) problems.push(`${here}: Item ${item[2]} has no title`)
    }
  }
  for (const item of items) for (const id of item.after ?? []) {
    if (!at.has(id)) problems.push(`line ${at.get(item.id)}: Item ${item.id} comes after unknown id ${id}`)
  }
  for (const cycle of cycles(items)) problems.push(`cycle: ${cycle.join(' -> ')}`)
  if (!aim.length) problems.push('no Aim: line')
  if (aim.length > MAX_AIM) problems.push(`the aim has ${aim.length} lines; keep it to ${MAX_AIM}`)
  if (lines.length > MAX_LINES) problems.push(`STATUS.md has ${lines.length} lines; keep it to about ${MAX_LINES} and link the details`)
  if (options.strict && problems.length) throw new Error(`STATUS.md has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`)
  return { aim, items, problems }
}
