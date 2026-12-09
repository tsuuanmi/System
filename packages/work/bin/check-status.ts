/**
 * The `statusmd` check (Item cm-4): fails on any problem in STATUS.md (a bad line, a duplicate ID, an unknown ID after
 * `after:`, a cycle), so a broken STATUS.md cannot merge. Usage: node packages/work/bin/check-status.ts [path] [--intents <file>]
 *
 * Item in-2: an `(intent: <12 hex>)` must be the prefix of exactly one stored `intent@1` Artifact. The check runs without a
 * Host and without an install, and the Artifact store is a DSH storage domain that only a running DSH opens, so it does not
 * open the store. `--intents <file>` names the stored `intent@1` IDs (one `sha256:<hex>` per line) to check against; without
 * it the existence check is skipped and the result says so in a `note:` line (never a silent pass).
 *
 * Item itemf-4: when `.system/items/` exists, `check-items.ts` checks its Item files too (and STATUS.md may be absent).
 *
 * Item itemlint-1: warns on stderr (`warning: <id>: ...`) for an open Item whose line cannot be a brief (names no tracked
 * path from `git ls-files`, or has neither `red first` nor `tests`), without changing the exit code.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { gitSync, readAtSync, toplevelSync } from '../../git/src/index.ts'
import { anchorProblems, entryTestsOf } from '../src/anchors.ts'
import { parseStatus } from '../src/status-parse.ts'

const HAS_TEST_CUE = /\b(?:red first|tests)\b/i

function trackedPaths(statusPath: string): Set<string> | undefined {
  for (const cwd of [dirname(resolve(statusPath)), process.cwd()]) {
    let top: string
    try {
      top = toplevelSync(cwd)
    } catch {
      continue // not inside a repository (git says exit 128 for that and for a real failure alike); the warnings are advisory, so try the next directory
    }
    return new Set(
      gitSync(top, ['ls-files', '-z'], {}, { maxBuffer: 64 * 1024 * 1024 })
        .split('\0')
        .filter(Boolean),
    )
  }
  return undefined
}

function namesTrackedPath(title: string, tracked: Set<string>): boolean {
  for (const token of title.split(/[\s()[\]{}<>,"'`;]+/)) {
    if (!token) continue
    const candidate = token.replace(/^\.\//, '').replace(/[:.]+$/, '')
    if (tracked.has(token) || (candidate && tracked.has(candidate))) return true
  }
  return false
}

/** Item anchor-1: the Anchor rule for the open lines added or changed against `SYSTEM_CHECK_BASE`; nothing is checked when it is unset. */
function anchorCheck(statusPath: string, text: string, items: ReturnType<typeof parseStatus>['items']): string[] {
  const base = process.env.SYSTEM_CHECK_BASE
  if (!base) return []
  const abs = resolve(statusPath)
  const top = toplevelSync(dirname(abs))
  const baseText = readAtSync(top, base, relative(top, abs).split('\\').join('/'))
  const before = new Map(baseText === undefined ? [] : parseStatus(baseText).items.map((i) => [i.id, i]))
  const readTree = (p: string): string | undefined => {
    try {
      return readFileSync(resolve(top, p), 'utf8')
    } catch {
      return undefined // absent or a directory: the rule reports it as missing
    }
  }
  const rel = relative(top, abs).split('\\').join('/')
  const lines = text.split('\n')
  /** The commit that wrote line `n` of the file (`blame --porcelain`: the first token of its first line); undefined for a line not yet committed (the all-zero commit). */
  const writer = (n: number): string | undefined => {
    const oid = gitSync(top, ['blame', '--porcelain', '-L', `${n},${n}`, '--', rel]).split(' ', 1)[0]
    return oid && /[^0]/.test(oid) ? oid : undefined
  }
  const found: string[] = []
  for (const item of items) {
    const old = before.get(item.id)
    if (item.done || (old && !old.done && old.title === item.title && old.workflow === item.workflow)) continue
    const at = lines.findIndex((line) => new RegExp(`^[-*] \\[[ xX]\\] ${item.id}(\\s|$)`).test(line)) + 1
    const commit = at ? writer(at) : undefined
    const read = commit ? (p: string) => readAtSync(top, commit, p) : readTree
    const entryTests = entryTestsOf(read('.system/repository.yaml') ?? '')
    for (const problem of anchorProblems(item, read, entryTests)) found.push(`${item.id}: ${problem}`)
  }
  return found
}

const args = process.argv.slice(2)
const flag = args.indexOf('--intents')
const intentsFile = flag >= 0 ? args.splice(flag, 2)[1] : undefined
const path = args[0] ?? 'STATUS.md'
try {
  let top: string | undefined
  try {
    top = toplevelSync(dirname(resolve(path)))
  } catch {
    top = undefined // not inside a repository: there is no `.system/items/` to read
  }
  // Item itemf-4 (ADR-0033): `.system/items/` is checked too when it exists; the module imports zod, so it is loaded only then.
  // N-1: STATUS.md is still checked when present; the release after the one that ships itemf-10 removes that path.
  if (top && existsSync(resolve(top, '.system/items'))) {
    const { checkItems } = await import('./check-items.ts')
    const found = checkItems(top)
    if (found.problems.length)
      throw new Error(
        `.system/items has ${found.problems.length} problem${found.problems.length === 1 ? '' : 's'}:\n${found.problems.map((p) => `  ${p}`).join('\n')}`,
      )
    console.log(`.system/items: ${found.count} Items, no problems`)
    if (!existsSync(path)) process.exit(0)
  }
  const text = readFileSync(path, 'utf8')
  const { items } = parseStatus(text, { strict: true })
  const withIntent = items.filter((item) => item.intent)
  const problems: string[] = []
  let note = ''
  if (intentsFile) {
    const stored = readFileSync(intentsFile, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const lines = text.split('\n')
    for (const item of withIntent) {
      const found = new Set(stored.filter((id) => id.startsWith(`sha256:${item.intent}`)))
      const at = lines.findIndex((line) => new RegExp(`^[-*] \\[[ xX]\\] ${item.id}(\\s|$)`).test(line)) + 1
      if (found.size !== 1)
        problems.push(
          `line ${at}: Item ${item.id} names intent ${item.intent}, ${found.size ? `which matches ${found.size} stored Artifacts` : 'which is not a stored intent@1 Artifact'}`,
        )
    }
  } else if (withIntent.length) {
    note = `\nnote: ${withIntent.length} intent prefix${withIntent.length === 1 ? '' : 'es'} not checked: no Artifact store is reachable from this check (pass --intents <file> of stored intent@1 IDs)`
  }
  if (problems.length)
    throw new Error(`STATUS.md has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`)
  const tracked = trackedPaths(path)
  for (const item of items) {
    if (item.done) continue
    if (tracked && !namesTrackedPath(item.title, tracked)) {
      console.error(`warning: ${item.id}: line names no tracked path of the repository`)
    }
    if (!HAS_TEST_CUE.test(item.title)) {
      console.error(`warning: ${item.id}: line names neither "red first" nor "tests"`)
    }
  }
  const anchors = anchorCheck(path, text, items)
  if (anchors.length)
    throw new Error(
      `${anchors.length} open Item line${anchors.length === 1 ? '' : 's'} added or changed break the Anchor rule (ADR-0029):\n${anchors.map((p) => `  ${p}`).join('\n')}`,
    )
  console.log(`${path}: ${items.length} Items, no problems${note}`)
} catch (error) {
  console.error(`${path}: ${(error as Error).message}`)
  process.exit(1)
}
