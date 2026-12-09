/**
 * The Anchor rule of ADR-0029 decision 2, a pure function over one Item line (Item anchor-1). No imports, so the `statusmd` check
 * runs it before an install, like `status-parse.ts`. An Anchor is a backticked path followed by `: "<excerpt>"`.
 */

/** The part of an Item `anchorProblems` reads: its title (markers `after`, `released`, `intent`, `workflow`, `branch` removed) and its Workflow. */
export interface AnchorItem {
  title: string
  workflow?: string | undefined
}

/** The part of an `item@1` file `itemFileAnchorProblems` reads. */
export interface AnchorFileItem {
  anchors: readonly { path: string; excerpt: string }[]
  files: readonly { path: string; new?: boolean | undefined }[]
  tests?: readonly { path: string }[]
  entryNone?: string | undefined
  workflow?: string | undefined
}

const ANCHOR = /`([^`\s]+)`:\s*"([^"]*)"/g
const TICKED = /`([^`]+)`/g
/** A backticked token as a path: `new <path>` (a file to create) or one token without whitespace; anything else (a command) is none. */
const TOKEN = /^(new\s+)?(\S+)$/
const ENTRY_NONE = /\(entry: none — [^)]*\S[^)]*\)/
const normalise = (text: string): string => text.replace(/\s+/g, ' ').trim()
const hasExtension = (path: string): boolean => /\.[A-Za-z0-9]+$/.test(path)

/** A repository path as the rule reads one: a `/`, an extension or a closing `/`, and none of the marks of a pattern, a placeholder or a path outside the repository. */
function isPath(token: string): boolean {
  if (/^[~/]|[<>*${}|]/.test(token) || !token.includes('/')) return false
  return token.endsWith('/') || hasExtension(token)
}

/**
 * The repository paths a line names, each once: an Anchor's, then the other backticked ones that are paths, `new <path>` as its path. One token without whitespace is
 * read by `isPath`; a token holding whitespace (a command) is none. The one extractor `anchorProblems` and `newTask` share.
 */
export function pathsOf(title: string): string[] {
  const paths = [...title.matchAll(ANCHOR)].map((m) => m[1]!)
  for (const [, token] of title.replace(ANCHOR, ' ').matchAll(TICKED)) {
    const m = TOKEN.exec(token!)
    if (m && isPath(m[2]!)) paths.push(m[2]!)
  }
  return [...new Set(paths)]
}

/** The Anchors (`{path, excerpt}`) of an Item line's title, in order. */
export function titleAnchors(title: string): { path: string; excerpt: string }[] {
  return [...title.matchAll(ANCHOR)].map((m) => ({ path: m[1]!, excerpt: m[2]! }))
}

/**
 * The directories of `entryTests` in `.system/repository.yaml`'s text, each with a closing `/`; empty when the key is absent or its value cannot be
 * read (rule 4 is then off). Reads that one key, as a flow `[a, b]` or a block list, a ` #` comment after a value dropped.
 */
export function entryTestsOf(text: string): string[] {
  const lines = text.split('\n')
  const at = lines.findIndex((l) => /^entryTests:/.test(l))
  if (at < 0) return []
  const uncomment = (s: string) => s.replace(/(^|\s)#.*$/, '')
  const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2')
  const inline = /^entryTests:\s*\[(.*)\]\s*$/.exec(uncomment(lines[at]!))
  const values = inline ? inline[1]!.split(',') : []
  if (!inline) {
    for (const l of lines.slice(at + 1)) {
      const item = /^\s+-\s+(.*)$/.exec(uncomment(l))
      if (!item) {
        if (l.trim() && !l.trim().startsWith('#')) break
        continue
      }
      values.push(item[1]!)
    }
  }
  return values
    .map(unquote)
    .filter(Boolean)
    .map((d) => (d.endsWith('/') ? d : `${d}/`))
}

export function checkAnchors(anchors: readonly { path: string; excerpt: string }[], read: (path: string) => string | undefined, emptyReason: string): string[] {
  const problems: string[] = []
  if (!anchors.length) problems.push(emptyReason)
  for (const { path, excerpt } of anchors) {
    const text = read(path)
    if (text === undefined) problems.push(`Anchor \`${path}\` is missing`)
    else if (!normalise(excerpt)) problems.push(`Anchor \`${path}\` has an empty excerpt (quote the text that must be there)`)
    else if (!normalise(text).includes(normalise(excerpt))) problems.push(`Anchor \`${path}\` does not hold "${excerpt}"`)
  }
  return problems
}

function checkEntryTests(
  named: readonly string[],
  workflow: string | undefined,
  entryTests: readonly string[],
  hasEntryNone: boolean,
  noneHint: string,
  problems: string[],
): void {
  if (!entryTests.length || (workflow !== undefined && workflow !== 'develop')) return
  const source = named.some((p) => !p.endsWith('/') && !/\.md$/i.test(p))
  const dirs = entryTests.map((d) => (d.endsWith('/') ? d : `${d}/`))
  if (source && !named.some((p) => dirs.some((d) => p.startsWith(d))) && !hasEntryNone)
    problems.push(`names a source file but no test under ${dirs.join(' or ')} (${noneHint})`)
}

/**
 * The problems of one Item line, empty when it conforms. `read` gives a file of the tree the Task starts from (undefined when absent);
 * `entryTests` the repository's entry-test directories (empty turns rule 4 off).
 */
export function anchorProblems(item: AnchorItem, read: (path: string) => string | undefined, entryTests: readonly string[]): string[] {
  const matches = [...item.title.matchAll(ANCHOR)]
  const problems = checkAnchors(
    matches.map((m) => ({ path: m[1]!, excerpt: m[2]! })),
    read,
    'no Anchor (a backticked path followed by `: "excerpt"`)',
  )
  const named: string[] = matches.map((m) => m[1]!)
  const rest = item.title.replace(ANCHOR, ' ')
  for (const [, token] of rest.matchAll(TICKED)) {
    const m = TOKEN.exec(token!)
    if (!m || !isPath(m[2]!)) continue
    const path = m[2]!
    named.push(path)
    if (!m[1] && read(path) === undefined && !path.endsWith('/')) problems.push(`path \`${path}\` is missing (write \`new ${path}\` for a file to create)`)
  }
  checkEntryTests(named, item.workflow, entryTests, ENTRY_NONE.test(item.title), 'name one, or write (entry: none — <reason>)', problems)
  return problems
}

/** The Anchor rule for an `item@1` file: its `anchors[]`, its `files[]` that are not `new`, and `entryTests` when applicable. */
export function itemFileAnchorProblems(item: AnchorFileItem, read: (path: string) => string | undefined, entryTests: readonly string[]): string[] {
  const problems = checkAnchors(item.anchors, read, 'no Anchor (anchors[] is empty)')
  for (const file of item.files) {
    if (!file.new && read(file.path) === undefined && !file.path.endsWith('/'))
      problems.push(`path \`${file.path}\` is missing (mark it new: true for a file to create)`)
  }
  const named = [...item.anchors.map((a) => a.path), ...item.files.map((f) => f.path), ...(item.tests?.map((t) => t.path) ?? [])]
  checkEntryTests(named, item.workflow, entryTests, item.entryNone !== undefined, 'name one, or set entryNone', problems)
  return problems
}

const underDirs = (path: string, entryTests: readonly string[]): boolean =>
  !path.endsWith('/') && entryTests.some((d) => path.startsWith(d.endsWith('/') ? d : `${d}/`))

/**
 * donetest-1: the test files a STATUS.md line's Done when names under `entryTests`: the backticked paths after "Done when:", read as the Anchor
 * rule reads the line (`pathsOf`). None for a line with an entry-none marker or without a Done when.
 */
export function doneWhenTests(title: string, entryTests: readonly string[]): string[] {
  const at = /\bDone when:\s*/.exec(title)
  if (!at || ENTRY_NONE.test(title)) return []
  return pathsOf(title.slice(at.index + at[0].length)).filter((p) => underDirs(p, entryTests))
}

/** donetest-1: the same for an `item@1` file: the `test` path of each `doneWhen` entry under `entryTests`; none when it says `entryNone`. */
export function doneWhenFileTests(
  item: { doneWhen: readonly { test?: { path: string } | undefined }[]; entryNone?: string | undefined },
  entryTests: readonly string[],
): string[] {
  if (item.entryNone !== undefined) return []
  return [...new Set(item.doneWhen.flatMap((d) => (d.test && underDirs(d.test.path, entryTests) ? [d.test.path] : [])))]
}
