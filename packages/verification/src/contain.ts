/**
 * The containment of a Check: the bubblewrap command line for a policy, and a trial run of it. The argument list is
 * built directly, so the policy is one function and can be shown and tested alone.
 *
 * The filesystem is read-only everywhere, `/tmp` and `/var/tmp` are private, each hidden root is an empty tmpfs, and what
 * must stay visible is bound back after the hiding (bubblewrap applies its options in order, so a later bind goes over an
 * earlier mount). A read-only bind does not stop a connection to a Unix socket, so only the system directories are left in
 * view, and a directory in view that holds a listening socket is put together again without it. Written for bubblewrap
 * 0.4.0: only options its `--help` lists are used.
 */
import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'

/** The directories of the root that hold the installed system. They stay in view. */
const SYSTEM = ['/bin', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/sbin', '/sys', '/usr']
/** Mounted fresh by `containArgs`. */
const FRESH = ['/dev', '/proc', '/tmp']

const rootDirectories = (): string[] => readdirSync('/', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `/${entry.name}`)

/** Every other directory of the root, to be hidden: services keep their sockets in them, and the machine's users their data. */
export const dataRoots = (): string[] => rootDirectories().filter((path) => !SYSTEM.includes(path) && !FRESH.includes(path))

export interface Policy {
  /** Each is replaced by an empty tmpfs. */
  hidden: readonly string[]
  /** Bound read-only after the hiding. A socket named here is open; one in a directory named here is not. */
  readable: readonly string[]
  /** Bound read-write after the hiding, with every socket in it. */
  writable: readonly string[]
  /** False gives the command a network namespace of its own, with no interface. */
  network: boolean
  /** The command's working directory. */
  cwd: string
}

const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const isSocket = (path: string): boolean => {
  try {
    return lstatSync(path).isSocket()
  } catch {
    return false
  }
}

/**
 * The options that take the listening Unix sockets under `roots` out of view. bubblewrap cannot mount over a socket, so
 * the directory of one becomes a tmpfs with every other entry bound back; a socket made there later is not seen either.
 * `/proc/net/unix` names a socket by the address it was bound to: one bound to a relative path is not found.
 */
function withoutSockets(roots: readonly string[]): string[] {
  const addresses = readFileSync('/proc/net/unix', 'utf8').split('\n').map((line) => /^(?:\S+\s+){7}(\/.*)$/.exec(line)?.[1])
  const sockets = [...new Set(addresses.filter((path) => path !== undefined))].map(real).filter(isSocket)
  // By the name the root is bound under, which may be a symlink on the machine.
  const directories = roots.flatMap((root) => {
    const target = real(root)
    return sockets.filter((path) => path !== target && within(path, target)).map((path) => join(root, relative(target, dirname(path))))
  })
  // A parent before its child, which it binds back.
  return [...new Set(directories)].sort().flatMap((directory) => [
    '--tmpfs', directory,
    ...readdirSync(directory, { withFileTypes: true }).filter((entry) => !entry.isSocket()).flatMap((entry) => {
      const path = join(directory, entry.name)
      return entry.isSymbolicLink() ? ['--symlink', readlinkSync(path), path] : ['--ro-bind-try', path, path]
    }),
  ])
}

/** The bubblewrap options for `policy`, ending with `--`: the command to run follows. */
export function containArgs(policy: Policy): string[] {
  const named = policy.readable.filter((path) => isSocket(real(path)))
  const readable = policy.readable.filter((path) => !named.includes(path))
  const bind = (path: string) => ['--ro-bind', path, path]
  return [
    '--ro-bind', '/', '/',
    '--dev', '/dev',
    '--proc', '/proc',
    '--tmpfs', '/tmp',
    // Before the hiding, so that nothing hidden is bound back.
    ...withoutSockets(rootDirectories().filter((path) => SYSTEM.includes(path))),
    ...policy.hidden.flatMap((path) => ['--tmpfs', path]),
    '--dir', '/var/tmp',
    ...readable.flatMap(bind),
    ...withoutSockets(readable),
    ...named.flatMap(bind),
    ...policy.writable.flatMap((path) => ['--bind', path, path]),
    '--unshare-pid',
    ...(policy.network ? [] : ['--unshare-net']),
    '--die-with-parent',
    '--chdir', policy.cwd,
    '--',
  ]
}

/**
 * The toolchain directories of `path` (the PATH of the Check) that lie under a hidden root, to be bound back: a `bin`
 * entry by its parent, so that a Node installation's `lib` comes with it, any other entry as it is. The exceptions are
 * `~/.local/bin`, whose parent also holds the user's data (`~/.local/share`, `~/.local/state`), so only `bin` and `lib` come
 * back, and a `bin` directly in a hidden root (`~/bin`), which comes back alone. An entry that does not exist or is not
 * absolute is skipped. A symlinked entry is returned under both its names.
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
      if (basename(name) !== 'bin' || roots.some((root) => within(root, prefix))) found.add(name)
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
