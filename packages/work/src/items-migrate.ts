/**
 * `system items migrate` (ADR-0033 decision 7, Item itemf-9): a STATUS.md read into `item@1` files, one per open line and one per done line an open Item
 * names in `after` or `released` (directly or through other done lines). A pure function over the text: the command writes the files. The Anchors and paths
 * are those of the one extractor (`anchors.ts`); a line that names no test gets `entryNone` and is listed in `incomplete`, for the caller to fill.
 */
import { stringify } from 'yaml'
import { pathsOf, titleAnchors } from './anchors.ts'
import { itemSchema, TITLE_MAX, type ItemFile } from './item.ts'
import { parseStatus, type Item } from './status-parse.ts'

export const MIGRATED = 'migrated from STATUS.md'
const TEST_PATH = /\.test\.[A-Za-z0-9]+$|(^|\/)tests?\//
const SMOKE_PATH = /(^|\/)smoke\/.*\.test\.[A-Za-z0-9]+$/
const ENTRY_NONE = /\(entry: none — ([^)]*\S[^)]*)\)/
const DONE_WHEN = /\bDone when:\s*(.*?)\s*$/

export interface MigratedItem {
  id: string
  /** The file's path relative to the repository, `.system/items/<id>.yaml`. */
  path: string
  text: string
  /** Why the file is not complete (it names no tests); the caller fills it before the repository check accepts it. */
  incomplete?: string
}

/** The goal's first clause (up to a colon, semicolon, dash or sentence end), cut at the title limit, on one line. */
export function titleOf(goal: string): string {
  const line = goal.replace(/\s+/g, ' ').trim()
  const clause = line.split(/:\s|;\s|\s[—–-]\s|\.\s/, 1)[0]!.trim() || line
  return clause.slice(0, TITLE_MAX).trim()
}

/** The paths a line marks `new` (`new <path>` in backticks). */
function newPaths(title: string): Set<string> {
  const out = new Set<string>()
  for (const [, token] of title.matchAll(/`([^`]+)`/g)) {
    const m = /^new\s+(\S+)$/.exec(token!)
    if (m) out.add(m[1]!)
  }
  return out
}

/** What the line says of a path: its clause (between commas, semicolons, "and" and sentence ends). None when the line has no clause for it, never a placeholder. */
function whyOf(line: string, path: string): string | undefined {
  const clause = line.split(/;\s|,\s|\sand\s|\.\s/).find((c) => c.includes(path))
  return clause?.trim().slice(0, 200) || undefined
}

function fileOf(item: Item): ItemFile {
  const anchors = titleAnchors(item.title)
  const fresh = newPaths(item.title)
  const paths = pathsOf(item.title)
  const entryNone = ENTRY_NONE.exec(item.title)?.[1]?.trim()
  const tests = paths.filter((p) => TEST_PATH.test(p)).map((path) => ({ path, name: anchors.find((a) => a.path === path)?.excerpt ?? MIGRATED }))
  const smoke = paths.find((p) => SMOKE_PATH.test(p))
  const done = DONE_WHEN.exec(item.title)?.[1]
  return {
    id: item.id,
    title: titleOf(item.title),
    goal: item.title,
    anchors,
    files: paths.flatMap((path) => {
      const why = whyOf(item.title, path)
      return why ? [{ path, why, ...(fresh.has(path) ? { new: true } : {}) }] : []
    }),
    tests,
    ...(entryNone !== undefined ? { entryNone } : smoke !== undefined ? { entry: smoke } : { entryNone: MIGRATED }),
    doneWhen: done ? [{ text: done }] : [],
    ...(item.after ? { after: item.after } : {}),
    ...(item.released ? { released: item.released } : {}),
    ...(item.intent ? { intent: item.intent } : {}),
    ...(item.workflow ? { workflow: item.workflow } : {}),
    ...(item.branch ? { branch: item.branch } : {}),
  }
}

/** The Item files of a STATUS.md's text. Throws when the text has a problem a file cannot carry (a duplicate ID, an unknown `after`, a cycle). */
export function migrateStatus(text: string, options: { batchPrefix?: string } = {}): MigratedItem[] {
  const { items } = parseStatus(text, { ...options, strict: false })
  const by = new Map(items.map((i) => [i.id, i]))
  const wanted = new Set(items.filter((i) => !i.done).map((i) => i.id))
  const queue = [...wanted]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const dep of [...(by.get(id)?.after ?? []), ...(by.get(id)?.released ?? [])]) {
      if (by.has(dep) && !wanted.has(dep)) {
        wanted.add(dep)
        queue.push(dep)
      }
    }
  }
  return items
    .filter((i) => wanted.has(i.id))
    .map((item) => {
      const file = fileOf(item)
      const parsed = itemSchema.safeParse(file)
      if (!parsed.success) throw new Error(`Item ${item.id}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'item'}: ${i.message}`).join('; ')}`)
      return {
        id: item.id,
        path: `.system/items/${item.id}.yaml`,
        text: stringify(parsed.data),
        ...(file.tests.length ? {} : { incomplete: 'names no tests (entryNone and tests to fill)' }),
      }
    })
}
