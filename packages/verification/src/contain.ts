/**
 * The containment of a Check: the bubblewrap command line for a policy, and a trial run of it. The argument list is
 * built directly, so the policy is one function and can be shown and tested alone.
 *
 * The filesystem is read-only everywhere, `/tmp` is private, each hidden root is an empty tmpfs, and what must stay
 * visible is bound back after the hiding (bubblewrap applies its options in order, so a later bind goes over an earlier
 * mount). Written for bubblewrap 0.4.0: only options its `--help` lists are used.
 */
import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, realpathSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, sep } from 'node:path'

export interface Policy {
  /** Each is replaced by an empty tmpfs. */
  hidden: readonly string[]
  /** Bound read-only after the hiding. */
  readable: readonly string[]
  /** Bound read-write after the hiding. */
  writable: readonly string[]
  /** False gives the command a network namespace of its own, with no interface. */
  network: boolean
  /** The command's working directory. */
  cwd: string
}

/** The bubblewrap options for `policy`, ending with `--`: the command to run follows. */
export function containArgs(policy: Policy): string[] {
  return [
    '--ro-bind', '/', '/',
    '--dev', '/dev',
    '--proc', '/proc',
    '--tmpfs', '/tmp',
    ...policy.hidden.flatMap((path) => ['--tmpfs', path]),
    ...policy.readable.flatMap((path) => ['--ro-bind', path, path]),
    ...policy.writable.flatMap((path) => ['--bind', path, path]),
    '--unshare-pid',
    ...(policy.network ? [] : ['--unshare-net']),
    '--die-with-parent',
    '--chdir', policy.cwd,
    '--',
  ]
}

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * The toolchain directories of `path` (the PATH of the Check) that lie under a hidden root, to be bound back: a `bin`
 * entry by its parent, so that a Node installation's `lib` comes with it, any other entry as it is. The exception is
 * `~/.local/bin`: its parent also holds the user's data (`~/.local/share`, `~/.local/state`), so only `bin` and `lib` come
 * back. An entry that does not exist or is not absolute is skipped. A symlinked entry is returned under both its names.
 */
export function toolchainRoots(path: string | undefined, hidden: readonly string[]): string[] {
  const roots = hidden.flatMap((root) => [root, real(root)])
  const found = new Set<string>()
  for (const entry of (path ?? '').split(delimiter)) {
    if (!isAbsolute(entry) || !existsSync(entry)) continue
    const target = real(entry)
    if (!roots.some((root) => within(entry, root) || within(target, root))) continue
    for (const name of new Set([entry, target])) {
      const prefix = dirname(name)
      if (basename(name) !== 'bin') found.add(name)
      else if (basename(prefix) !== '.local') found.add(prefix)
      else for (const part of [name, join(prefix, 'lib')]) if (existsSync(part)) found.add(part)
    }
  }
  return [...found]
}

/** A failure to establish the containment: the command was not run. */
export class ContainmentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContainmentError'
  }
}

/** The executable `bwrap` names: as given when it has a directory, else the first match on the PATH of this process. */
export function resolveBwrap(bwrap: string): string {
  const candidates = bwrap.includes('/') ? [bwrap] : (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, bwrap))
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // Not here; try the next directory.
    }
  }
  throw new ContainmentError(`containment is not available: ${bwrap} was not found or cannot be run; the Check was not run`)
}

/**
 * Run `/bin/true` under the policy. The Check runs only when this succeeds: the same arguments prove that every path
 * can be bound and that unprivileged user namespaces work. A failure never falls back to running unconfined.
 */
export async function probe(bwrap: string, args: readonly string[], env: Record<string, string> = {}): Promise<void> {
  const executable = resolveBwrap(bwrap)
  await new Promise<void>((resolve, reject) => {
    execFile(executable, [...args, '/bin/true'], { env, timeout: 30_000, killSignal: 'SIGKILL' }, (error, _stdout, stderr) => {
      if (!error) return resolve()
      reject(new ContainmentError(`containment is not available: a trial run of ${bwrap} failed (${stderr.trim() || error.message}); the Check was not run`))
    })
  })
}
