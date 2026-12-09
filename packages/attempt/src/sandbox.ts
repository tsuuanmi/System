/**
 * The Account's `sandbox` option (ADR-0023, amending ADR-0016 decision 2; ADR-0016 decisions 3, 6): DSH's Sandbox (`ctx.sandbox.confine`) around a CLI Runtime's process, the same OS user.
 * Pure: the policy of an attempt is built from the host's facts (the passwd home, the repository's git directory), which are arguments; runtime-cli's agent.ts confines.
 *
 * Hidden: the directory that holds the passwd home (`/home`; the passwd home alone when that is `/`; ADR-0032), so every other home and `~/.ssh` too (not `$HOME`, which is the attempt's throwaway directory), and the Host's state under `$DSH_HOME/system`.
 * Bound, and all that is bound (`/tmp` is the Sandbox's own tmpfs, so what the attempt needs from under it is bound too) (the one statement; adapters/README.md points here):
 *  - the attempt's own directory, read-write;
 *  - for a step that writes the repository (`repo.write`, the default), the repository's git data read-write with its `config` and `hooks/`
 *    read-only over it (the attempt can commit, and cannot plant a hook the Host would run); for a step that does not (`writesRepository: false`,
 *    such as `repo.read`), the checkout (`ws.work`) is a read-only root over the attempt's directory and the common git directory is read-only
 *    (neither writable; the outputs directory and the attempt's home stay writable);
 *  - read-only, from under the passwd home or `/tmp`: each PATH entry itself, plus what its own files need (`needsOf`: the directory of the real path of a link that
 *    leaves the entry, the `lib` beside a `bin` that a link or a binary's `$ORIGIN/../lib` names, a `#!` interpreter's real directory, and the real
 *    directory of an executable a `#!` script names with the `lib` beside it when the script names a path in it), and the Runtime's
 *    binary by its real path's directory and no wider; never a PATH entry's parent as such;
 *  - read-only, the cache of the base's built `node_modules` that the attempt's worktree links (dependencies.ts);
 *  - read-write, each link anywhere under the attempt's home to an Account's state (`$DSH_HOME/system` or the home), by its target, unless the target is inside the attempt's root.
 *  - `npm_config_store_dir` is set to `<attempt>/.pnpm-store`, so `pnpm install` writes its store and locks only inside the attempt.
 *  - an install's `system` on PATH (its real path is `<install>/bin/system`): the real directory of the release the Host runs (not `current`, which can move), and no more of the install
 *    (`profile.yml`, the state directory and every other release stay hidden); the Attempt's own `system` (`attemptSandbox`) runs that release's entry.
 *  - read-only, a git installed under the passwd home (`SandboxHost.gitHelpers`, read once per policy): the exec-path of the git first on the Attempt's PATH
 *    (`git --exec-path`, where its helpers such as `git-remote-https` are) and the templates beside its prefix (`<prefix>/share/git-core/templates`, for
 *    `git init` and `git clone`), each only when it lies under the hidden home and never `<prefix>/share` as such (it holds `keyrings` and `pki`); a git under `/usr` adds nothing.
 *    The checks' Sandbox (verifiers' confine.ts) gets them through the same builder.
 * The network is kept.
 */
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  readSync,
  realpathSync,
  lstatSync,
  statSync,
  type Dirent,
} from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitSync } from '@system/git'
import { installDir } from '@system/work/contract'
import type { Workspace } from './workspace.ts'

/** What the host says; a test injects it. */
export interface SandboxHost {
  /** The operator's real home: the passwd entry, never $HOME. */
  home(): string
  /** The common git directory of the worktree at `work`, absolute, or undefined when it is not one. */
  gitCommonDir(work: string): string | undefined
  /** The release the Host runs (`hostRelease`), for the PATH an Attempt gets. */
  release(path: string | undefined): HostRelease | undefined
  /** The directories the git first on `path` reads its helpers and templates from: its exec-path and its templates when that directory exists. */
  gitHelpers(path: string | undefined): string[]
}

/** The real host. */
export const realHost = (): SandboxHost => ({
  home: () => userInfo().homedir,
  release: (path) => hostRelease(path),
  gitHelpers(path) {
    let exec: string
    try {
      exec = gitSync('/', ['--exec-path'], path === undefined ? {} : { PATH: path }).trim()
    } catch {
      return [] // no git, or one that cannot answer: nothing is added
    }
    if (!isAbsolute(exec)) return []
    const templates = join(dirname(dirname(exec)), 'share', 'git-core', 'templates')
    return [exec, ...(existsSync(templates) ? [templates] : [])]
  },
  gitCommonDir(work) {
    try {
      return gitSync(work, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim() || undefined
    } catch {
      return undefined // exit 128 is both "not a worktree" and a real failure, so it is not told apart: the layer then binds no git directory
    }
  },
})

/** The reason of an attempt that cannot get its layer (it never runs unwrapped). */
export const SANDBOX_LAYER_UNAVAILABLE = 'the sandbox layer cannot start'

/** What the host says about an attempt, as the policy needs it. */
interface PolicyFacts {
  /** The passwd home. */
  home: string
  /** `$DSH_HOME/system`. */
  state: string
  common?: { dir: string; hooks: boolean }
  /** Read-only binds, after the home is hidden. */
  readOnly: string[]
  /** What the attempt's home links to (an Account's login), read-write. */
  readWrite: string[]
  /** Whether the step writes the repository (`repo.write`). */
  writesRepository: boolean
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

/** The Sandbox policy of an attempt: its root is the workspace; when `writesRepository` is true, the git common dir is writable with its `config` and `hooks/` read-only over it, otherwise `ws.work` and the git common dir are read-only. */
export function sandboxPolicy(ws: Workspace, plan: PolicyFacts): AttemptPolicy {
  const { common, writesRepository } = plan
  const gitReadOnly = common ? (writesRepository ? [join(common.dir, 'config'), ...(common.hooks ? [join(common.dir, 'hooks')] : [])] : [common.dir]) : []
  return {
    mode: 'workspace-write',
    workspaceRoot: ws.root,
    additionalWritableRoots: writesRepository && common ? [common.dir] : [],
    hiddenRoots: [homesRoot(plan.home), plan.state],
    readOnlyRoots: [...plan.readOnly, ...(writesRepository ? [] : [ws.work]), ...gitReadOnly],
    writableFiles: [...plan.readWrite],
  }
}

/** Whether `path` is `dir` or lies in it (comparing whole path components). */
export const liesIn = (dir: string, path: string): boolean => {
  const r = relative(dir, path)
  return r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r)
}

/** Whether `path` lies strictly inside `dir` (comparing whole path components, never `dir` itself). */
export const under = (dir: string, path: string): boolean => liesIn(dir, path) && relative(dir, path) !== ''

/** What the Sandbox hides of the homes (ADR-0032): the directory that holds the passwd home (`/home`), the passwd home alone when that directory is `/`. */
export const homesRoot = (home: string): string => (dirname(home) === '/' ? home : dirname(home))

/** What the Sandbox hides from the attempt: strictly under the directory of the homes or `/tmp`. `home` is the passwd home. */
const hidden = (home: string, path: string) => under(homesRoot(home), path) || under('/tmp', path)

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
function needsOf(entry: string, home: string, real: (path: string) => string = realpathOrSelf): string[] {
  const out = new Set<string>([real(entry)])
  if (entry !== real(entry)) out.add(entry)
  const bin = real(entry),
    prefix = dirname(bin),
    lib = join(prefix, 'lib')
  let names: string[] = []
  try {
    names = readdirSync(bin).slice(0, MAX_ENTRIES)
  } catch {
    /* not a directory */
  }
  for (const name of names) {
    const path = join(bin, name),
      target = real(path)
    if (target === path && !lstatOf(path)?.isFile()) continue
    if (!liesIn(bin, target)) out.add(liesIn(lib, target) ? lib : dirname(target))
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
  const bins = named
    .map(real)
    .filter((p) => {
      try {
        const s = statSync(p)
        return s.isFile() && (s.mode & 0o111) !== 0
      } catch {
        return false
      }
    })
    .map(dirname)
  const libs = bins.map((bin) => join(dirname(bin), 'lib')).filter((lib) => named.some((p) => liesIn(lib, real(p))))
  return [...bins, ...libs]
}

const realpathOrSelf = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
const lstatOf = (path: string) => {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}
const headOf = (path: string): string | undefined => {
  let fd: number | undefined
  try {
    if (!statSync(path).isFile()) return undefined
    fd = openSync(path, 'r')
    const buf = Buffer.alloc(HEAD)
    return buf.toString('latin1', 0, readSync(fd, buf, 0, HEAD, 0))
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The links anywhere under `dir` (not followed), at most `depth` levels down. */
function linksUnder(dir: string, depth = 6): string[] {
  let entries: Dirent[] = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((e) => (e.isSymbolicLink() ? [join(dir, e.name)] : e.isDirectory() && depth > 0 ? linksUnder(join(dir, e.name), depth - 1) : []))
}

/**
 * The Runtime's command as the process is started in the Sandbox: a link under the hidden home is started by its real path, as the Sandbox
 * mounts real paths only (the link itself is gone with the home); any other command as it is.
 */
export function startCommand(command: string, home: string): string {
  return isAbsolute(command) && hidden(home, command) && existsSync(command) ? realpathOrSelf(command) : command
}

/** What an attempt's policy is built from; `release` is what `hostRelease` found, or undefined (a check, which gets no `system`, ADR-0023). */
interface AttemptInput {
  state: string
  command: string
  env: Record<string, string>
  writesRepository: boolean
  release: HostRelease | undefined
  /** The operator's data for this Attempt's repository (`attemptData`): variables given as they are; a value that is an existing absolute path is bound read-only, never writable. */
  data?: Record<string, string>
}

/** The policy of an attempt: the facts are read here, and nothing runs. `command` is the Runtime's binary, `env` the variables it will get. */
export function attemptPolicy(ws: Workspace, input: AttemptInput, host: SandboxHost = realHost()): AttemptPolicy {
  const home = host.home()
  // Under the hidden home: each PATH entry with what its own files need (`needsOf`), and the Runtime's binary by its real directory, no wider.
  const entries = (input.env.PATH ?? '')
    .split(delimiter)
    .filter(isAbsolute)
    .filter((d) => hidden(home, d) && existsSync(d))
  const command = isAbsolute(input.command) && hidden(home, input.command) && existsSync(input.command) ? [realpathOrSelf(input.command)] : []
  const release = input.release?.release
  // The script runs the Host's own Node (`process.execPath`) and the release: both are read-only when they lie under the hidden home.
  const own = release ? [release, dirname(realpathOrSelf(process.execPath))] : []
  const git = host
    .gitHelpers(input.env.PATH)
    .map(realpathOrSelf)
    .filter((d) => hidden(home, d) && existsSync(d))
  const all = [
    ...new Set([...entries.flatMap((d) => needsOf(d, home)), ...command.map(dirname), ...own.filter((d) => hidden(home, d) && existsSync(d)), ...git]),
  ]
  const readOnly = [...(ws.dependencies ? [dirname(ws.dependencies)] : []), ...all].filter(
    (d) => !all.some((o) => o !== d && liesIn(o, d) && lstatOf(o)?.isDirectory() && !lstatOf(o)?.isSymbolicLink()),
  )
  // Links anywhere in the attempt home to an Account's state (Antigravity's `.gemini/antigravity-cli/...`): bound where they lie, read-write, as the login refreshes in place.
  const readWrite = [
    ...new Set(
      linksUnder(ws.home)
        .map(realpathOrSelf)
        .filter((p) => existsSync(p) && (under(input.state, p) || under(home, p)) && !under(ws.root, p)),
    ),
  ]
  const writes = input.writesRepository
  const dir = host.gitCommonDir(ws.work)
  // The Sandbox mounts `hooks/` read-only, so a git directory with none gets an empty one (nothing there for the Host to run).
  if (writes && dir && !existsSync(join(dir, 'hooks'))) mkdirSync(join(dir, 'hooks'), { recursive: true })
  const data = Object.values(input.data ?? {}).filter((p) => isAbsolute(p) && existsSync(p))
  return sandboxPolicy(ws, {
    home,
    state: input.state,
    ...(dir ? { common: { dir, hooks: true } } : {}),
    readOnly: [...new Set([...readOnly, ...data])],
    readWrite,
    writesRepository: writes,
  })
}

/** The release the Host runs, with its entry (the `bin` field of packages/cli/package.json, as the install's launcher reads it). */
export interface HostRelease {
  release: string
  entry: string
}

/**
 * The release the running code lies in (sbxpre-3): the real path of this module (`moduleFile`), when it is under the real `<install>/releases`, and the
 * install's `bin/system` is on `path`. Never the `current` link, which a `system update` moves while an Attempt is being built; a Host that runs from
 * anywhere else (a checkout) has none. Resolved once per Attempt, and used for both the script and the read-only root.
 */
export function hostRelease(path: string | undefined, moduleFile: string = fileURLToPath(import.meta.url)): HostRelease | undefined {
  const install = installDir()
  const launcher = realpathOrSelf(join(install, 'bin', 'system'))
  if (
    !(path ?? '')
      .split(delimiter)
      .filter(isAbsolute)
      .some((d) => realpathOrSelf(join(d, 'system')) === launcher && existsSync(launcher))
  )
    return undefined
  const releases = realpathOrSelf(join(install, 'releases'))
  const resolved = realpathOrSelf(moduleFile)
  if (!liesIn(releases, resolved) || resolved === releases) return undefined
  const release = join(releases, relative(releases, resolved).split(sep)[0]!)
  try {
    const bin = JSON.parse(readFileSync(join(release, 'packages', 'cli', 'package.json'), 'utf8')).bin
    const rel = typeof bin === 'string' ? bin : bin?.system
    const entry = typeof rel === 'string' ? join(release, 'packages', 'cli', rel) : undefined
    return entry && existsSync(entry) ? { release, entry } : undefined
  } catch {
    return undefined
  }
}

/**
 * The variables and the policy of an attempt in the Sandbox, from one release (`host.release`, resolved once): when the Host runs from an install's release,
 * the Attempt gets its own `system` first on PATH, a script in its throwaway home that runs the release by its real path (the hidden home hides the `current`
 * link the install's launcher follows) with the Host's own Node (`process.execPath`, not the first `node` on PATH, which is the repository's pinned Node),
 * and the policy mounts that release and Node's directory read-only. Writing the script can throw (a file system failure): the caller ends the Attempt as a Sandbox failure.
 */
export function attemptSandbox(
  ws: Workspace,
  input: Omit<AttemptInput, 'release'>,
  host: SandboxHost = realHost(),
): { env: Record<string, string>; policy: AttemptPolicy } {
  const release = host.release(input.env.PATH)
  return { env: attemptEnv(ws, { ...input.env, ...input.data }, release), policy: attemptPolicy(ws, { ...input, release }, host) }
}

function attemptEnv(ws: Workspace, env: Record<string, string>, found: HostRelease | undefined): Record<string, string> {
  if (!found) return env
  const dir = join(ws.home, '.system-bin')
  mkdirSync(dir, { recursive: true })
  const script = join(dir, 'system')
  const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`
  writeFileSync(script, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(found.entry)} "$@"\n`)
  chmodSync(script, 0o755)
  return { ...env, PATH: [dir, env.PATH].filter(Boolean).join(delimiter) }
}
