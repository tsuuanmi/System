/** Shared by the tests: a real Cordis tree, and real git repositories in temporary directories. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { git, snapshot, type GitTree } from '@system/git'
import type { Registry } from '@system/work'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { TestContext } from 'node:test'

export interface Tree {
  subprocess: SubprocessRuntime
  dispose(): Promise<void>
}

/** Boots `file` (beside this one) in a home of its own; `work` stands for the Work Controller's registry. */
export async function bootTree(file = 'cordis.yml', work?: Registry): Promise<Tree & { ctx: Awaited<ReturnType<typeof boot>> }> {
  const home = mkdtempSync(join(tmpdir(), 'system-verification-home-'))
  process.env.DSH_HOME = home
  const ctx = await boot('test', resolve(import.meta.dirname, file), [], async (root) => {
    if (work) root.provide('work', work)
  })
  return {
    ctx,
    subprocess: ctx.get('subprocess') as SubprocessRuntime,
    async dispose() {
      await ctx.fiber.dispose()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

/** A repository in a temporary directory, with one commit per entry of `commits` (each a map of path to content). */
export async function makeRepo(t: TestContext, ...commits: Record<string, string>[]) {
  return makeRepoIn(tmpdir(), t, ...commits)
}

/** The same, in the directory `parent`. */
export async function makeRepoIn(parent: string, t: TestContext, ...commits: Record<string, string>[]): Promise<{ repository: string; trees: GitTree[] }> {
  const repository = mkdtempSync(join(parent, 'system-repo-'))
  t.after(() => rmSync(repository, { recursive: true, force: true }))
  await git(repository, ['init', '--quiet', '-b', 'main'])
  const trees: GitTree[] = []
  for (const [i, files] of commits.entries()) {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repository, path)), { recursive: true })
      writeFileSync(join(repository, path), content)
    }
    await git(repository, ['add', '--all'])
    await git(repository, ['commit', '--quiet', '-m', `commit ${i}`])
    trees.push(await snapshot(repository))
  }
  return { repository, trees }
}

type Rule = string | Rule[]
/** The rules of a `sandbox-exec` profile, as macOS reads their text. */
function rulesOf(profile: string): Rule[] {
  const stack: Rule[][] = [[]]
  for (const [token, string] of profile.matchAll(/#?"((?:[^"\\]|\\.)*)"|[()]|[^\s()"]+/g)) {
    if (token === '(') stack.push([])
    else if (token === ')') {
      const rule = stack.pop()!
      stack.at(-1)!.push(rule)
    } else stack.at(-1)!.push(string === undefined ? token : token.startsWith('#') ? string : string.replace(/\\(.)/g, '$1'))
  }
  assert.equal(stack.length, 1, 'every parenthesis is closed')
  return stack[0]!
}

/**
 * What a profile says of an operation on a real path: of the rules that match, those that name the narrowest class of the
 * operation count (`file-write*` before `file*`), and the last of them wins. Seen on macOS 15 and 26: after
 * `(deny file-write*)`, `(allow file* ...)` allows no write. For a Unix socket `path` is its file and `socket` is set. It
 * stands for the kernel of macOS as far as these profiles go, so that a test elsewhere can read one.
 */
export function allows(profile: string, operation: string, path: string, socket = false): boolean {
  const matches = (filter: Rule): boolean => {
    const [kind, ...rest] = filter as [string, ...Rule[]]
    if (kind === 'literal') return path === rest[0]
    if (kind === 'subpath') return path === rest[0] || path.startsWith(`${rest[0] as string}/`)
    if (kind === 'regex') return new RegExp(rest[0] as string).test(path)
    if (kind === 'remote' || kind === 'local') return socket && rest[0] === 'unix-socket' && rest.slice(1).every(matches)
    if (kind === 'target') return false
    throw new Error(`a filter this reader does not know: ${JSON.stringify(filter)}`)
  }
  /** How narrow a class is that holds the operation; -1 for one that does not. */
  const narrow = (one: string): number => (one === 'default' ? 0 : one === operation ? Infinity : one.endsWith('*') && operation.startsWith(one.slice(0, -1)) ? one.length : -1)
  let allowed = false
  let narrowest = 0
  for (const rule of rulesOf(profile)) {
    const [action, ...rest] = rule as [string, ...Rule[]]
    if (action === 'version') continue
    const width = Math.max(...rest.filter((one) => typeof one === 'string').map(narrow))
    const filters = rest.filter((one) => typeof one !== 'string' && one[0] !== 'with')
    if (width < narrowest || (filters.length && !filters.some(matches))) continue
    narrowest = width
    allowed = action === 'allow'
  }
  return allowed
}
