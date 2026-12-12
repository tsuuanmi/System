/**
 * The base's built `node_modules` for a sandboxed Attempt (Item sysfix-6). A cache keyed by the hash of the base's `pnpm-lock.yaml` is filled once,
 * outside the Sandbox, by `pnpm install --frozen-lockfile` in an export of the base commit; every Attempt on a lockfile of that hash then gets
 * its `node_modules` directories linked from it, so `pnpm install` is needed only when the lockfile changes. The Sandbox mounts the cache read-only.
 *
 * Layout in the worktree: each `node_modules` is a real directory whose entries link into the cache (a package of `.pnpm`, the `.pnpm` directory itself),
 * except a workspace link (a relative link out of `node_modules` into the source), which is recreated as it is, so it resolves to the worktree's own source.
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { delimiter, dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { git } from '@system/git'

const run = promisify(execFile)

export interface Dependencies {
  /** The cache directory (outside every attempt, mounted read-only into the Sandbox). */
  cache: string
  /** Fill `dir` (an export of the base commit): by default `pnpm install --frozen-lockfile`; a test counts the calls. */
  install?: (dir: string, signal?: AbortSignal) => Promise<void>
}

/** No time limit: an install ends by itself (success, or a network error), and its length depends on the machine. The corepack beside this process's own Node, which also leads the install's PATH (a bare name takes whichever Node is first on PATH). */
const pnpmInstall = async (dir: string, signal?: AbortSignal) => {
  const bin = dirname(process.execPath)
  await run(join(bin, 'corepack'), ['pnpm', 'install', '--frozen-lockfile'], {
    cwd: dir,
    signal,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` },
  })
}

/** Every `node_modules` directory of a tree, as paths relative to it (not entering one). */
function nodeModulesDirs(root: string, rel = ''): string[] {
  const out: string[] = []
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === '.git') continue
    const next = join(rel, e.name)
    if (e.name === 'node_modules') out.push(next)
    else out.push(...nodeModulesDirs(root, next))
  }
  return out
}

/** Make the cache entry of the worktree's lockfile (once), returning its directory, or undefined when the base has no lockfile. */
async function fillCache(work: string, deps: Dependencies, signal?: AbortSignal): Promise<string | undefined> {
  const lock = join(work, 'pnpm-lock.yaml')
  if (!existsSync(lock)) return undefined
  const key = createHash('sha256').update(readFileSync(lock)).digest('hex').slice(0, 32)
  const entry = join(deps.cache, key)
  if (existsSync(join(entry, 'done'))) return join(entry, 'tree')
  const tmp = join(deps.cache, `${key}.${process.pid}.${Date.now()}`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(join(tmp, 'tree'), { recursive: true })
  try {
    // The export: the base's tracked files, no `.git`, so nothing the cache holds is a worktree.
    const stdout = await git(work, ['ls-files', '-z'], {}, { maxBuffer: 256 * 1024 * 1024 })
    for (const file of stdout.split('\0').filter(Boolean)) {
      const from = join(work, file),
        st = lstatSync(from)
      mkdirSync(join(tmp, 'tree', file, '..'), { recursive: true })
      if (st.isSymbolicLink()) symlinkSync(readlinkSync(from), join(tmp, 'tree', file))
      else if (st.isFile()) copyFileSync(from, join(tmp, 'tree', file))
    }
    await (deps.install ?? pnpmInstall)(join(tmp, 'tree'), signal)
    mkdirSync(join(tmp, 'done'))
    try {
      renameSync(tmp, entry)
    } catch {
      rmSync(tmp, { recursive: true, force: true })
    } // another attempt filled it first
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true })
    throw error
  }
  return join(entry, 'tree')
}

/** Link the cached `node_modules` of every directory into the worktree. Returns the cache tree linked, if any. */
export async function linkDependencies(work: string, deps: Dependencies, signal?: AbortSignal): Promise<string | undefined> {
  const tree = await fillCache(work, deps, signal)
  if (!tree) return undefined
  for (const rel of nodeModulesDirs(tree)) {
    const from = join(tree, rel),
      to = join(work, rel)
    mkdirSync(to, { recursive: true })
    const entries = (dir: string) => readdirSync(dir, { withFileTypes: true })
    const place = (src: string, dst: string, depth: number): void => {
      for (const e of entries(src)) {
        const s = join(src, e.name),
          d = join(dst, e.name)
        if (lstatSync(d, { throwIfNoEntry: false })) continue
        if (e.isSymbolicLink()) {
          const target = readlinkSync(s),
            abs = resolve(src, target)
          // A link into the source is a workspace link: keep it as it is (relative), so it resolves to the worktree's own source.
          symlinkSync(isWorkspace(abs, tree) ? target : abs, d)
        } else if (e.isDirectory() && (e.name.startsWith('@') || e.name === '.bin') && depth === 0) {
          mkdirSync(d, { recursive: true })
          place(s, d, 1)
        } else if (e.isDirectory()) symlinkSync(s, d)
        else copyFileSync(s, d)
      }
    }
    place(from, to, 0)
  }
  return tree
}

/** Whether `abs` is in the cache's source: under the tree but not inside any `node_modules`. */
const isWorkspace = (abs: string, tree: string) => {
  const r = relative(tree, abs)
  return !r.startsWith('..') && !r.split(sep).includes('node_modules')
}
