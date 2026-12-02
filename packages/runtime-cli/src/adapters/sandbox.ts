/**
 * The Account's `sandbox` option (ADR-0023, amending ADR-0016 decision 2; ADR-0016 decisions 3, 6): DSH's Sandbox (`ctx.sandbox.confine`) around a CLI Runtime's process, the same OS user.
 * Pure: the policy of an attempt is built from the host's facts (the passwd home, the repository's git directory), which are arguments; agent.ts confines.
 *
 * Hidden: the passwd home (not `$HOME`, which is the attempt's throwaway directory), so `~/.ssh` too, and the Host's state under `$DSH_HOME/system`.
 * Bound, and all that is bound (`/tmp` is the Sandbox's own tmpfs, so what the attempt needs from under it is bound too) (the one statement; adapters/README.md points here):
 *  - the attempt's own directory, read-write;
 *  - the repository's git data read-write with its `config` and `hooks/` read-only over it (the attempt can commit, and cannot plant a hook the Host would run);
 *  - read-only, from under the passwd home or `/tmp`: each PATH entry itself, plus what its own files need (`needsOf`: the directory of the real path of a link that
 *    leaves the entry, the `lib` beside a `bin` that a link or a binary's `$ORIGIN/../lib` names, a `#!` interpreter's real directory, and the real
 *    directory of an executable a `#!` script names with the `lib` beside it when the script names a path in it), and the Runtime's
 *    binary by its real path's directory and no wider; never a PATH entry's parent as such;
 *  - read-only, the cache of the base's built `node_modules` that the attempt's worktree links (dependencies.ts);
 *  - read-write, each link anywhere under the attempt's home to an Account's state (`$DSH_HOME/system` or the home), by its target, unless the target is inside the attempt's root.
 *  - `npm_config_store_dir` is set to `<attempt>/.pnpm-store`, so `pnpm install` writes its store and locks only inside the attempt.
 * The network is kept.
 */
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, lstatSync, statSync, type Dirent } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative } from 'node:path'
import type { Workspace } from '../workspace.ts'

/** The Account's option: `true`. The keys of sb-1 (`allowRead`, `allowedDomains`) are gone with Claude Code's own sandbox. */
export type SandboxOption = true

/** What the host says; a test injects it. */
export interface SandboxHost {
  /** The operator's real home: the passwd entry, never $HOME. */
  home(): string
  /** The common git directory of the worktree at `work`, absolute, or undefined when it is not one. */
  gitCommonDir(work: string): string | undefined
}

/** The real host. */
export const realHost = (): SandboxHost => ({
  home: () => userInfo().homedir,
  gitCommonDir(work) {
    try {
      return execFileSync('git', ['-C', work, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined
    } catch {
      return undefined
    }
  },
})

/** The reason of an attempt that cannot get its layer (it never runs unwrapped). */
export const SANDBOX_LAYER_UNAVAILABLE = 'the sandbox layer cannot start'

/** The Account's `sandbox` option, checked: `true`, or why it is refused. */
export function parseSandbox(value: unknown): SandboxOption | undefined {
  if (value === undefined) return undefined
  if (value !== true) throw new Error('sandbox must be true (the keys of the Claude Code sandbox of sb-1 are gone)')
  return true
}

/** What the host says about an attempt, as the policy needs it. */
export interface PolicyFacts {
  /** The passwd home. */
  home: string
  /** `$DSH_HOME/system`. */
  state: string
  common?: { dir: string; hooks: boolean }
  /** Read-only binds, after the home is hidden. */
  readOnly: string[]
  /** What the attempt's home links to (an Account's login), read-write. */
  readWrite: string[]
}

/** The policy of an attempt for DSH's Sandbox (`@deepseek-ai/dsh-sandbox-local`, with the System patch): the facts in `plan` as fields, nothing read. */
export interface AttemptPolicy {
  mode: 'workspace-write'
  workspaceRoot: string
  additionalWritableRoots: string[]
  hiddenRoots: string[]
  readOnlyRoots: string[]
  writableFiles: string[]
}

/** The Sandbox policy of an attempt: its root is the workspace, the git common dir is writable with its `config` and `hooks/` read-only over it. */
export function sandboxPolicy(ws: Workspace, plan: PolicyFacts): AttemptPolicy {
  const { common } = plan
  return {
    mode: 'workspace-write',
    workspaceRoot: ws.root,
    additionalWritableRoots: common ? [common.dir] : [],
    hiddenRoots: [plan.home, plan.state],
    readOnlyRoots: [...plan.readOnly, ...(common ? [join(common.dir, 'config'), ...(common.hooks ? [join(common.dir, 'hooks')] : [])] : [])],
    writableFiles: [...plan.readWrite],
  }
}

const under = (home: string, path: string) => { const r = relative(home, path); return r !== '' && !r.startsWith('..') && !isAbsolute(r) }
/** What the Sandbox hides from the attempt: the passwd home and its own `/tmp`. */
const hidden = (home: string, path: string) => under(home, path) || under('/tmp', path)
const within = (dir: string, path: string) => path === dir || under(dir, path)

/** How much of an executable is read to see what it names: a shebang is on its first line, an ELF's `$ORIGIN/../lib` run path in its early dynamic strings. */
const HEAD = 64 * 1024
/** A PATH entry with more files than this is not read further (it is bound as a directory all the same). */
const MAX_ENTRIES = 500

/**
 * What a PATH entry needs besides itself, by what its own files say (never a list of directory names):
 *  - a link that leaves the entry needs the directory of its real path, and no wider;
 *  - a link into `<prefix>/lib`, or a binary naming `$ORIGIN/../lib`, where `<prefix>` is the directory above the entry's real path, needs
 *    that `lib` (nvm's `bin/npm` is a link into `../lib/node_modules`, a JDK's `java` finds `../lib`);
 *  - a `#!` interpreter needs the directory of its real path;
 *  - a `#!` script needs the real directory of each executable it names, and the `lib` beside it when it names a path in that `lib` (`scriptNeeds`).
 * Only paths under `home` are returned: the rest of the machine is visible already.
 */
export function needsOf(entry: string, home: string, real: (path: string) => string = realpathOrSelf): string[] {
  const out = new Set<string>([real(entry)])
  if (entry !== real(entry)) out.add(entry)
  const bin = real(entry), prefix = dirname(bin), lib = join(prefix, 'lib')
  let names: string[] = []
  try { names = readdirSync(bin).slice(0, MAX_ENTRIES) } catch { /* not a directory */ }
  for (const name of names) {
    const path = join(bin, name), target = real(path)
    if (target === path && !lstatOf(path)?.isFile()) continue
    if (!within(bin, target)) out.add(within(lib, target) ? lib : dirname(target))
    const head = headOf(target)
    if (head === undefined) continue
    if (head.startsWith('#!')) {
      const interpreter = head.slice(2).split('\n')[0]!.trim().split(/\s+/)[0]
      if (interpreter && isAbsolute(interpreter)) out.add(dirname(real(interpreter)))
      for (const need of scriptNeeds(head, real)) out.add(need)
    } else if (head.includes('$ORIGIN/../lib')) out.add(lib)
  }
  return [...out].filter((d) => hidden(home, d) && existsSync(d))
}

/**
 * What a `#!` script needs by the absolute paths it names (a wrapper such as x11vnc unpacked without root, which sets `LD_LIBRARY_PATH`
 * and execs its binary): each that is an executable file, by its real directory; and the `lib` beside that directory when the script names
 * a path within it. A file it names that is not executable (a token, a config) is not a need.
 */
function scriptNeeds(text: string, real: (path: string) => string): string[] {
  const named = [...new Set(text.match(/(?<![\w.~$}-])\/[^\s"'`:;|&<>(){}$]+/g) ?? [])]
  const bins = named.map(real).filter((p) => { try { const s = statSync(p); return s.isFile() && (s.mode & 0o111) !== 0 } catch { return false } }).map(dirname)
  const libs = bins.map((bin) => join(dirname(bin), 'lib')).filter((lib) => named.some((p) => within(lib, real(p))))
  return [...bins, ...libs]
}

const realpathOrSelf = (path: string) => { try { return realpathSync(path) } catch { return path } }
const lstatOf = (path: string) => { try { return lstatSync(path) } catch { return undefined } }
const headOf = (path: string): string | undefined => {
  let fd: number | undefined
  try {
    if (!statSync(path).isFile()) return undefined
    fd = openSync(path, 'r')
    const buf = Buffer.alloc(HEAD)
    return buf.toString('latin1', 0, readSync(fd, buf, 0, HEAD, 0))
  } catch { return undefined } finally { if (fd !== undefined) closeSync(fd) }
}

/** The links anywhere under `dir` (not followed), at most `depth` levels down. */
function linksUnder(dir: string, depth = 6): string[] {
  let entries: Dirent[] = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  return entries.flatMap((e) => (e.isSymbolicLink() ? [join(dir, e.name)] : e.isDirectory() && depth > 0 ? linksUnder(join(dir, e.name), depth - 1) : []))
}

/**
 * The Runtime's command as the process is started in the Sandbox: a link under the hidden home is started by its real path, as the Sandbox
 * mounts real paths only (the link itself is gone with the home); any other command as it is.
 */
export function startCommand(command: string, home: string): string {
  return isAbsolute(command) && hidden(home, command) && existsSync(command) ? realpathOrSelf(command) : command
}

/** The policy of an attempt: the facts are read here, and nothing runs. `command` is the Runtime's binary, `env` the variables it will get. */
export function attemptPolicy(ws: Workspace, input: { state: string; command: string; env: Record<string, string> }, host: SandboxHost = realHost()): AttemptPolicy {
  const home = host.home()
  // Under the hidden home: each PATH entry with what its own files need (`needsOf`), and the Runtime's binary by its real directory, no wider.
  const entries = (input.env.PATH ?? '').split(delimiter).filter(isAbsolute).filter((d) => hidden(home, d) && existsSync(d))
  const command = isAbsolute(input.command) && hidden(home, input.command) && existsSync(input.command) ? [realpathOrSelf(input.command)] : []
  const all = [...new Set([...entries.flatMap((d) => needsOf(d, home)), ...command.map(dirname)])]
  const readOnly = [...(ws.dependencies ? [dirname(ws.dependencies)] : []), ...all].filter((d) => !all.some((o) => o !== d && within(o, d) && lstatOf(o)?.isDirectory() && !lstatOf(o)?.isSymbolicLink()))
  // Links anywhere in the attempt home to an Account's state (Antigravity's `.gemini/antigravity-cli/...`): bound where they lie, read-write, as the login refreshes in place.
  const readWrite = [...new Set(linksUnder(ws.home).map(realpathOrSelf).filter((p) => existsSync(p) && (under(input.state, p) || under(home, p)) && !under(ws.root, p)))]
  const dir = host.gitCommonDir(ws.work)
  // The Sandbox mounts `hooks/` read-only, so a git directory with none gets an empty one (nothing there for the Host to run).
  if (dir && !existsSync(join(dir, 'hooks'))) mkdirSync(join(dir, 'hooks'), { recursive: true })
  return sandboxPolicy(ws, { home, state: input.state, ...(dir ? { common: { dir, hooks: true } } : {}), readOnly, readWrite })
}
