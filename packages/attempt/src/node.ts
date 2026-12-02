/**
 * The Node a repository asks for (PROP-0007 decision 3), for the PATH of a check and of a Worker alike (fl-3): a Worker whose PATH has an older
 * Node runs `system` into "needs Node >=24.9" and its tests wait out their timeouts.
 *
 * `engines.node` is a node-semver range; no `semver` package is a dependency of the workspace, so `satisfies` reads the subset a repository
 * writes: `||` alternatives, space-separated comparators (`>=`, `>`, `<=`, `<`, `=`), `^`, `~`, `x`/`X`/`*` wildcards, hyphen ranges and prereleases.
 */
import { execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

interface Version {
  major: number
  minor: number
  patch: number
  pre: (string | number)[]
}
const VERSION = /^[=v\s]*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\s*$/
const parse = (text: string): Version | undefined => {
  const m = VERSION.exec(text)
  if (!m) return undefined
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [] }
}
const compare = (a: Version, b: Version): number => {
  const d = a.major - b.major || a.minor - b.minor || a.patch - b.patch
  if (d) return d
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i],
      y = b.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    if (typeof x === 'number') return -1
    if (typeof y === 'number') return 1
    return x < y ? -1 : 1
  }
  return 0
}

interface Comparator {
  op: '>=' | '>' | '<=' | '<' | '='
  v: Version /** `<X.0.0` upper bound of a caret, tilde or wildcard: it excludes the prereleases of X. */
  bound?: true
}
const WILD = /^[xX*]$/
const PARTIAL = /^[=v]*(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

interface Partial {
  major?: number
  minor?: number
  patch?: number
  pre?: string
}
/** A partial version (`1`, `1.2`, `1.x`, `1.2.3-rc.1`) as numbers, with `undefined` for each part left open. */
function partial(text: string): Partial | undefined {
  const m = PARTIAL.exec(text)
  if (!m) return undefined
  const n = (s: string | undefined) => (s === undefined || WILD.test(s) ? undefined : Number(s))
  const major = n(m[1]),
    minor = major === undefined ? undefined : n(m[2]),
    patch = minor === undefined ? undefined : n(m[3])
  return { major, minor, patch, ...(m[4] ? { pre: m[4] } : {}) }
}
const full = (p: Partial): Version => ({ major: p.major ?? 0, minor: p.minor ?? 0, patch: p.patch ?? 0, pre: p.pre ? parse(`0.0.0-${p.pre}`)!.pre : [] })
/** `<major.minor.patch-0`: below every prerelease of that version. */
const below = (major: number, minor: number, patch: number): Comparator => ({ op: '<', v: { major, minor, patch, pre: [0] }, bound: true })

/** One comparator word as the comparators it stands for; undefined when it is not understood. */
function expand(word: string): Comparator[] | undefined {
  const m = /^(>=|<=|>|<|=|\^|~>?)?(.*)$/.exec(word)!
  const p = partial(m[2]!)
  if (!p) return undefined
  const op = m[1] ?? ''
  if (p.major === undefined) return op === '<' ? [below(0, 0, 0)] : []
  const v = full(p)
  switch (op) {
    case '>=':
      return [{ op: '>=', v }]
    case '<=':
      return p.minor === undefined ? [below(p.major + 1, 0, 0)] : p.patch === undefined ? [below(p.major, p.minor + 1, 0)] : [{ op: '<=', v }]
    case '>':
      return p.minor === undefined
        ? [{ op: '>=', v: full({ major: p.major + 1 }) }]
        : p.patch === undefined
          ? [{ op: '>=', v: full({ major: p.major, minor: p.minor + 1 }) }]
          : [{ op: '>', v }]
    case '<':
      return [{ op: '<', v }]
    case '^': {
      const upper =
        p.major > 0 || p.minor === undefined
          ? below(p.major + 1, 0, 0)
          : p.minor > 0 || p.patch === undefined
            ? below(0, p.minor + 1, 0)
            : below(0, 0, p.patch + 1)
      return [{ op: '>=', v }, upper]
    }
    case '~':
    case '~>':
      return [{ op: '>=', v }, p.minor === undefined ? below(p.major + 1, 0, 0) : below(p.major, p.minor + 1, 0)]
    default:
      if (p.minor === undefined) return [{ op: '>=', v }, below(p.major + 1, 0, 0)]
      if (p.patch === undefined) return [{ op: '>=', v }, below(p.major, p.minor + 1, 0)]
      return [{ op: '=', v }]
  }
}

/** A comparator set (the part between `||`), with hyphen ranges (`1.2 - 2`) rewritten. */
function comparators(set: string): Comparator[] | undefined {
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(set.trim())
  const words = hyphen
    ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`]
    : set
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .reduce<string[]>((out, word) => {
          // `>= 1.2.3` written with a space belongs to its operand.
          if (/^(>=|<=|>|<|=|\^|~>?)$/.test(out.at(-1) ?? '')) out[out.length - 1] += word
          else out.push(word)
          return out
        }, [])
  const all: Comparator[] = []
  for (const word of words) {
    const part = expand(word)
    if (!part) return undefined
    all.push(...part)
  }
  return all
}

const holds = (v: Version, c: Comparator) => {
  const d = compare(v, c.v)
  return c.op === '>=' ? d >= 0 : c.op === '>' ? d > 0 : c.op === '<=' ? d <= 0 : c.op === '<' ? d < 0 : d === 0
}

/** Whether `version` satisfies `range` (node-semver's subset above). An empty range, `*` and `x` accept every release; a range that is not understood accepts nothing. */
export function satisfies(version: string, range: string): boolean {
  const v = parse(version)
  if (!v) return false
  return range.split('||').some((set) => {
    const list = comparators(set)
    if (!list || !list.every((c) => holds(v, c))) return false
    // A prerelease only satisfies a set that names a prerelease of the same major.minor.patch.
    return !v.pre.length || list.some((c) => !c.bound && c.v.pre.length > 0 && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch)
  })
}

/** A Node install: its version and the `bin` directory that holds `node`. */
export interface InstalledNode {
  version: string
  bin: string
}

/** The layouts of the known version managers, as directories of one entry per version: nvm, fnm, asdf, mise and Volta. */
function managerRoots(env: NodeJS.ProcessEnv, home: string): { dir: string; bin: (entry: string) => string }[] {
  const plain = (entry: string) => join(entry, 'bin')
  const fnm = (entry: string) => join(entry, 'installation', 'bin')
  return [
    { dir: join(env.NVM_DIR ?? join(home, '.nvm'), 'versions', 'node'), bin: plain },
    { dir: join(env.FNM_DIR ?? join(home, '.local', 'share', 'fnm'), 'node-versions'), bin: fnm },
    { dir: join(home, '.fnm', 'node-versions'), bin: fnm },
    { dir: join(env.ASDF_DATA_DIR ?? join(home, '.asdf'), 'installs', 'nodejs'), bin: plain },
    { dir: join(env.MISE_DATA_DIR ?? join(home, '.local', 'share', 'mise'), 'installs', 'node'), bin: plain },
    { dir: join(env.VOLTA_HOME ?? join(home, '.volta'), 'tools', 'image', 'node'), bin: plain },
  ]
}

/** The Node installs of the machine: the `node` of every PATH directory (asked its own `--version`) and those of the version managers' directories. */
export function installedNodes(env: NodeJS.ProcessEnv = process.env, home = homedir()): InstalledNode[] {
  const found: InstalledNode[] = []
  const have = new Set<string>()
  const add = (bin: string, version: string) => {
    if (parse(version) && !have.has(bin)) {
      have.add(bin)
      found.push({ version, bin })
    }
  }
  for (const { dir, bin } of managerRoots(env, home)) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir)) if (parse(entry) && existsSync(join(bin(join(dir, entry)), 'node'))) add(bin(join(dir, entry)), entry)
  }
  for (const dir of (env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const node = join(dir, 'node')
    try {
      accessSync(node, constants.X_OK)
      // A shim (Volta's) answers for a version of its own, so the `node` is asked, not its directory's name.
      add(dir, execFileSync(node, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim())
    } catch {
      /* not a Node, or one that does not run */
    }
  }
  return found
}

/**
 * The `bin` directory of a Node that satisfies the `engines.node` of the repository at `worktree`: this process's own when it does, else the newest
 * of `installed` (the `node` on PATH and the version managers' installs). Undefined when the repository names no Node; an error when none satisfies it.
 */
export function nodeBin(worktree: string, installed: () => InstalledNode[] = installedNodes): string | undefined {
  let range: string | undefined
  try {
    range = JSON.parse(readFileSync(join(worktree, 'package.json'), 'utf8'))?.engines?.node
  } catch {
    return undefined
  }
  if (typeof range !== 'string') return undefined
  if (satisfies(process.versions.node, range)) return dirname(process.execPath)
  const all = installed()
  const found = all.filter((n) => satisfies(n.version, range!)).sort((a, b) => compare(parse(b.version)!, parse(a.version)!))[0]
  if (!found)
    throw new Error(
      `no installed Node satisfies engines.node ${range} (this is ${process.version}; found ${all.map((n) => n.version).join(', ') || 'none'} on PATH and in the version managers' directories)`,
    )
  return found.bin
}
