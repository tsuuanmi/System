/**
 * The Anchor rule of ADR-0029 decision 2, a pure function over one Item line (Item anchor-1). No imports, so the `statusmd` check
 * runs it before an install, like `status-parse.ts`. An Anchor is a backticked path followed by `: "<excerpt>"`.
 */

/** The part of an Item `anchorProblems` reads: its title (markers `after`, `released`, `intent`, `workflow`, `branch` removed) and its Workflow. */
export interface AnchorItem {
  title: string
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

/**
 * The problems of one Item line, empty when it conforms. `read` gives a file of the tree the Task starts from (undefined when absent);
 * `entryTests` the repository's entry-test directories (empty turns rule 4 off).
 */
export function anchorProblems(item: AnchorItem, read: (path: string) => string | undefined, entryTests: readonly string[]): string[] {
  const problems: string[] = []
  const anchors = [...item.title.matchAll(ANCHOR)]
  if (!anchors.length) problems.push('no Anchor (a backticked path followed by `: "excerpt"`)')
  const named: string[] = []
  for (const [, path, excerpt] of anchors) {
    named.push(path!)
    const text = read(path!)
    if (text === undefined) problems.push(`Anchor \`${path}\` is missing`)
    else if (!normalise(excerpt!)) problems.push(`Anchor \`${path}\` has an empty excerpt (quote the text that must be there)`)
    else if (!normalise(text).includes(normalise(excerpt!))) problems.push(`Anchor \`${path}\` does not hold "${excerpt}"`)
  }
  const rest = item.title.replace(ANCHOR, ' ')
  for (const [, token] of rest.matchAll(TICKED)) {
    const m = TOKEN.exec(token!)
    if (!m || !isPath(m[2]!)) continue
    const path = m[2]!
    named.push(path)
    if (!m[1] && read(path) === undefined && !path.endsWith('/')) problems.push(`path \`${path}\` is missing (write \`new ${path}\` for a file to create)`)
  }
  if (entryTests.length && (item.workflow === undefined || item.workflow === 'develop')) {
    const source = named.some((p) => !p.endsWith('/') && !/\.md$/i.test(p))
    const dirs = entryTests.map((d) => (d.endsWith('/') ? d : `${d}/`))
    if (source && !named.some((p) => dirs.some((d) => p.startsWith(d))) && !ENTRY_NONE.test(item.title))
      problems.push(`names a source file but no test under ${dirs.join(' or ')} (name one, or write (entry: none — <reason>))`)
  }
  return problems
}
