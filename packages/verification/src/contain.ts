/**
 * The containment of a Check: for a policy, the bubblewrap command line (`containArgs`) or the rules of a `sandbox-exec`
 * profile on macOS (`containRules`), and a trial run. Each is built directly, so the policy is one function and can be
 * shown and tested alone.
 *
 * Under bubblewrap the filesystem is read-only everywhere, `/tmp` and `/var/tmp` are private, each hidden root is an empty tmpfs, and what
 * must stay visible is bound back after the hiding (bubblewrap applies its options in order, so a later bind goes over an
 * earlier mount). A read-only bind does not stop a connection to a Unix socket, so only the system directories are left in
 * view, and a directory in view that holds a listening socket is put together again without it, or refused. Written for
 * bubblewrap 0.4.0: only options its `--help` lists are used.
 */
import { isUtf8 } from 'node:buffer'
import { execFile } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** The directories of the root that hold the installed system. They stay in view. */
const SYSTEM = ['/bin', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/sbin', '/sys', '/usr']
const SYSTEM_MACOS = ['/Applications', '/Library', '/System', '/bin', '/dev', '/opt', '/private', '/sbin', '/usr']
/** Mounted fresh by `containArgs`. */
const FRESH = ['/dev', '/proc', '/tmp']

const rootDirectories = (): string[] => readdirSync('/', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `/${entry.name}`)

/**
 * The same for macOS, with the temporary directories in `/private`, which all programs share. The last is the volume of
 * all data under its second name: the kernel names a file by the first, `/Users/...`, and this holds should it not.
 */
export const dataRootsMacos = (): string[] =>
  [...rootDirectories().filter((path) => !SYSTEM_MACOS.includes(path)), '/private/tmp', '/private/var/tmp', '/private/var/folders', '/System/Volumes/Data']

/** Every other directory of the root, to be hidden: services keep their sockets in them, and the machine's users their data. */
export const dataRoots = (): string[] => rootDirectories().filter((path) => !SYSTEM.includes(path) && !FRESH.includes(path))

/** A failure to establish the containment: the command was not run. */
export class ContainmentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContainmentError'
  }
}

export interface Policy {
  /** Each is replaced by an empty tmpfs; on macOS, refused. */
  hidden: readonly string[]
  /** Bound read-only after the hiding, on macOS allowed. A socket named here is open; one in a directory named here is not. */
  readable: readonly string[]
  /** Bound read-write after the hiding, with every socket in it. */
  writable: readonly string[]
  /** False gives the command a network namespace of its own, with no interface; on macOS every connection is refused. */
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

/**
 * A name on Linux is bytes, and need not be UTF-8. Here a path from the machine is a string of one character a byte, for
 * the functions of `node:path`; `bytes` gives it to the file system and `text` to bubblewrap.
 */
const bytes = (path: string): Buffer => Buffer.from(path, 'latin1')
const fromText = (path: string): string => Buffer.from(path).toString('latin1')
const text = (path: string): string => {
  if (!isUtf8(bytes(path))) throw new Error(`the name ${JSON.stringify(path)} is not UTF-8`)
  return bytes(path).toString()
}

const isSocket = (path: string): boolean => {
  try {
    return lstatSync(path).isSocket()
  } catch {
    return false
  }
}

/**
 * The listening Unix sockets with a file, from `/proc/net/unix`. It names a socket by the address it was bound to, as it
 * is: a newline in a name looks like the end of its line. So every start of the text that ends at a newline, as far as an
 * address can reach (108 bytes), is a candidate, and the file system says which are sockets.
 */
function listening(): string[] {
  const table = readFileSync('/proc/net/unix', 'latin1')
  const addresses = new Set<string>()
  for (const { 0: { length }, index } of table.matchAll(/^\S+: (?:\S+ +){6}(?=\/)/gm)) {
    const address = table.slice(index + length, index + length + 109)
    for (let end = address.indexOf('\n'); end !== -1; end = address.indexOf('\n', end + 1)) addresses.add(address.slice(0, end))
  }
  return [...addresses].flatMap((path) => {
    try {
      return lstatSync(bytes(path)).isSocket() ? [realpathSync.native(bytes(path), 'buffer').toString('latin1')] : []
    } catch {
      // Gone, or out of this user's reach and so of the Check's.
      return []
    }
  })
}

/** The entries beside sockets that are bound back at most, in all: bubblewrap's time grows with the square of its mounts. */
const NEIGHBOURS = 200

/**
 * The options that take the listening Unix sockets under `roots` out of view, but those under `hidden`, which are out of
 * view already. bubblewrap cannot mount over a socket, so the directory of one becomes a tmpfs with every other entry bound
 * back; a socket made there later is not seen either. A directory that cannot be put together so is a ContainmentError.
 */
function withoutSockets(roots: readonly string[], hidden: readonly string[] = []): string[] {
  const sockets = listening().filter((path) => !hidden.some((root) => within(path, fromText(root))))
  // By the name the root is bound under, which may be a symlink on the machine.
  const directories = new Set(roots.flatMap((root) => {
    const target = fromText(real(root))
    return sockets.filter((path) => path !== target && within(path, target)).map((path) => join(fromText(root), relative(target, dirname(path))))
  }))
  let left = NEIGHBOURS
  // A parent before its child, which it binds back.
  return [...directories].sort().flatMap((directory) => {
    try {
      const entries = readdirSync(bytes(directory), { withFileTypes: true, encoding: 'buffer' })
      if ((left -= entries.length) < 0) throw new Error(`it has ${entries.length} entries, and at most ${NEIGHBOURS} are bound back in all`)
      return ['--tmpfs', text(directory), ...entries.filter((entry) => !entry.isSocket()).flatMap((entry) => {
        const path = join(directory, entry.name.toString('latin1'))
        return entry.isSymbolicLink()
          ? ['--symlink', text(readlinkSync(bytes(path), 'buffer').toString('latin1')), text(path)]
          : ['--ro-bind-try', text(path), text(path)]
      })]
    } catch (error) {
      throw new ContainmentError(`containment is not available: a Unix socket listens in ${bytes(directory)}, and the directory cannot be shown without it (${(error as Error).message}); the Check was not run. `
        + 'Stop what listens there, or keep the directory out of view: a system directory by naming it in `hide`, another by taking it off `readable` or PATH and naming in `readable` only what the Check needs of it')
    }
  })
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
    ...withoutSockets(rootDirectories().filter((path) => SYSTEM.includes(path)), policy.hidden),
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

/** What a program writes to in `/dev` without a terminal. */
const DEVICES = ['(literal "/dev/null")', '(literal "/dev/zero")', '(literal "/dev/dtracehelper")', '(subpath "/dev/fd")']
const quoted = (path: string): string => `"${path.replace(/["\\]/g, '\\$&')}"`
const subpath = (path: string): string => `(subpath ${quoted(path)})`

/**
 * Every class of file operations that a rule here names. A rule for a wider class does not go over an earlier one for a
 * narrower class in it: after `(deny file-write*)`, `(allow file* ...)` allows no write. So a rule that is to go over
 * others names them all.
 */
const FILES = 'file* file-read* file-write* file-link file-map-executable process-exec*'

/**
 * The rules of `policy` for a `sandbox-exec` profile that allows everything before them: the last rule that matches wins,
 * among those for the same class of operations.
 * The kernel compares real paths, so every path is resolved here, to its own upper and lower case too, and one that is to
 * be opened and is not there is a ContainmentError. Of two paths the longer one comes later, so what is hidden in an
 * opened directory stays hidden; a path named both ways is open.
 */
export function containRules(policy: Policy): string {
  const opened = (path: string): string => {
    try {
      return realpathSync.native(path)
    } catch (error) {
      throw new ContainmentError(`containment is not available: ${path} cannot be opened to the Check (${(error as Error).message}); the Check was not run`)
    }
  }
  // One that is not there can be made while the Check runs, so it is refused where it would be.
  const place = (path: string): string => {
    try {
      return realpathSync.native(path)
    } catch (error) {
      if (dirname(path) === path) return path
      // Without a slash at the end, which would ask for what a link leads to.
      const name = join(place(dirname(path)), basename(path))
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !lstatSync(name, { throwIfNoEntry: false })?.isSymbolicLink()) return name
      const target = readlinkSync(name)
      return place(isAbsolute(target) ? target : `${dirname(name)}/${target}`)
    }
  }
  const hidden = policy.hidden.map(place)
  const readable = policy.readable.map(opened)
  const writable = policy.writable.map(opened)
  // Who writes a directory can rename what is in it, and no rule names a hidden path under its new name.
  for (const path of hidden) for (const root of writable) {
    if (![...readable, ...writable].includes(path) && within(path, root)) throw new ContainmentError(`containment is not available: ${path} cannot be hidden in ${root}, which the Check can write; the Check was not run`)
  }
  const sockets = [...readable.filter(isSocket), ...(policy.network ? ['/private/var/run/mDNSResponder'] : [])]
  // What leads to an opened path, through every link on the way: a program that resolves a path looks at each part of it.
  const leading = new Set(['/'])
  for (const path of [...policy.readable, ...policy.writable]) {
    const parts = path.split(sep)
    for (let at = '/'; parts.length;) {
      const next = join(at, parts.shift()!)
      leading.add(next)
      if (lstatSync(next).isSymbolicLink()) {
        const target = readlinkSync(next)
        if (isAbsolute(target)) at = '/'
        parts.unshift(...target.split(sep))
      } else leading.add(at = realpathSync.native(next)) // In the case the disk has.
    }
  }
  const paths = [
    ...hidden.map((path) => ({ path, rule: `(deny ${FILES} ${subpath(path)})` })),
    ...readable.map((path) => ({ path, rule: `(allow file-read* file-map-executable process-exec* ${subpath(path)})` })),
    ...writable.map((path) => ({ path, rule: `(allow ${FILES} ${subpath(path)})` })),
  ]
  return [
    // A hard link would give a file that is only read a second name that is written.
    '(deny file-write* file-link)',
    `(allow file-write* ${DEVICES.join(' ')})`,
    // The terminals of the user's other sessions.
    '(deny file-read* (regex #"^/dev/ttys"))',
    ...paths.sort((a, b) => a.path.length - b.path.length).map(({ rule }) => rule),
    `(allow file-read-metadata ${[...leading].map((path) => `(literal ${quoted(path)})`).join(' ')})`,
    policy.network ? '(deny network-outbound (remote unix-socket))' : '(deny network*)',
    ...[...writable, ...sockets].map((path) => `(allow network-outbound (remote unix-socket ${subpath(path)}))`),
    ...writable.map((path) => `(allow network-bind network-inbound (local unix-socket ${subpath(path)}))`),
    // A debugger reads and steers what it is attached to: only a process of the Check.
    '(deny mach-priv-task-port)(allow mach-priv-task-port (target same-sandbox))',
    // Another program would act for the Check, outside these rules; and top, which a job runs outside its sandbox, writes a file.
    '(deny lsopen)(deny appleevent-send)(deny process-exec (literal "/usr/bin/top"))',
  ].join('')
}

/** What of a tool's own directory comes back with its `bin`. Its settings and login files (`~/.cargo/credentials.toml`) lie beside these. */
const INSTALLED = ['bin', 'lib', 'lib64', 'libexec']

/**
 * The toolchain directories of `path` (the PATH of the Check) that lie under a hidden root, to be bound back: a `bin`
 * entry with the other `INSTALLED` directories beside it, so that a Node installation's `lib` comes with it, any other
 * entry as it is, and so is a `bin` directly in a hidden root (`~/bin`). An entry that does not exist or is not absolute
 * is skipped. A symlinked entry is returned under both its names.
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
      else for (const part of INSTALLED.map((directory) => join(prefix, directory))) if (existsSync(part)) found.add(part)
    }
  }
  return [...found]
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
 * Run a command that does nothing under the policy; `what` names the containment in the reason. The Check runs only when
 * this succeeds: the same arguments prove, on Linux, that every path can be bound and that unprivileged user namespaces
 * work, and on macOS that the profile can be applied. A failure never falls back to running unconfined.
 */
export async function probe(what: string, [file, ...args]: readonly string[], env: Record<string, string | undefined> = {}, cwd?: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    execFile(file!, args, { env, cwd, timeout: 30_000, killSignal: 'SIGKILL' }, (error, _stdout, stderr) => {
      if (!error) return resolve()
      reject(new ContainmentError(`containment is not available: a trial run of ${what} failed (${stderr.trim() || error.message}); the Check was not run`))
    })
  })
}
