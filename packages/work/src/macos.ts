/**
 * What stands for a process namespace on macOS, which has none: a launchd job for each command. The kernel puts all a job
 * starts in one coalition, which a process cannot leave by a fork, a session or an emptied environment. Removing a job
 * does not end its coalition, so whoever ends a command lists the coalition, kills, and looks again until it is empty.
 *
 * `../bin/macos-namespace.ts` runs the command. This file is what it shares with the Host: the programs of macOS, the look
 * at a coalition, the records in the Host home from which a later Host settles, and the settlement's part of the platform.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Platform, Profile } from './processes.ts'

/** By their full path: a `PATH` may hold others of these names, with other options. */
export const TOOLS = {
  launchctl: '/bin/launchctl',
  sandboxExec: '/usr/bin/sandbox-exec',
  ps: '/bin/ps',
  perl: '/usr/bin/perl',
  sysctl: '/usr/sbin/sysctl',
}
export type Tools = typeof TOOLS

/** What the programs of macOS get as their environment: nothing of the Host's or of a command's. */
const TOOL_ENV = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' }
const TOOL_MS = 30_000
/** How long a coalition may take to be empty after the first KILL. */
const GONE_MS = 10_000
/** The wait before a failed look is repeated. */
const AGAIN_MS = 1_000
const PROGRAM = join(import.meta.dirname, '..', 'bin', 'macos-namespace.ts')

export interface Settings {
  tools: Tools
  /** The directory of the records, in the Host home: `TMPDIR` is another one for a service than in a shell. */
  records: string
}

/** A job of an Attempt, as a later Host needs it. */
export interface Job {
  label: string
  /** The private directory of its sockets and its property list. */
  directory: string
  /** The start of the machine it belongs to: a coalition's number means nothing after another. */
  boot: string
  /** Absent until the job has said it, and no command runs before that is recorded. */
  coalition?: string
}

/**
 * Run one of the programs, in a session of its own: a signal to the group of the caller is the caller's to answer, and
 * does not end what it asks. `code` is null when it did not run to an end of its own.
 */
export function run(file: string, args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], cwd: '/', env: TOOL_ENV })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk
    })
    // With what it started, which may hold its streams.
    const late = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {}
    }, TOOL_MS)
    const end = (code: number | null, why: string) => {
      clearTimeout(late)
      resolve({ code, stdout, stderr: stderr.trim() || why })
    }
    child.on('error', (error) => end(null, error.message))
    child.on('close', (code, signal) => end(code, signal ? `ended by ${signal}` : `exit status ${code}`))
  })
}

async function output(file: string, args: readonly string[]): Promise<string> {
  const { code, stdout, stderr } = await run(file, args)
  if (code !== 0) throw new Error(`${file} failed: ${stderr}`)
  return stdout
}

/**
 * Prints the coalition of this process, then the processes that are in one of those named. The call is proc_info for
 * PROC_PIDCOALITIONINFO, which Apple does not document. ps has ended before the first call, and perl leaves itself out.
 * A process that has ended (ESRCH) is in none. One of this user that is there and gives no answer fails the whole look,
 * because it may be one of those looked for; one of another user cannot be a process this one started, but for setuid.
 */
const LOOK = `
my ($ps, @wanted) = @ARGV;
sub coalition { my $b = "\\0" x 64; my $n = syscall(336, 2, $_[0] + 0, 20, 1, $b, 64); $n > 0 ? unpack("Q", $b) : undef }
my $own = coalition($$) or die "the coalition of a process cannot be read: $!\\n";
print "$own\\n";
exit 0 unless @wanted;
my %wanted = map { $_ => 1 } @wanted;
open my $list, "-|", $ps, "-ax", "-o", "pid=", "-o", "uid=" or die "$ps: $!\\n";
my @seen = map { [split] } <$list>;
close $list or die "$ps failed\\n";
die "$ps does not list this process\\n" unless grep { $_->[0] == $$ } @seen;
for (@seen) {
  my ($pid, $uid) = @$_;
  next if $pid == $$;
  my $in = coalition($pid);
  if (defined $in) { print "$pid\\n" if $wanted{$in} }
  elsif ($! + 0 != 3 && $uid == $<) { die "the coalition of process $pid cannot be read: $!\\n" }
}
`

/** The coalition of the caller, and the processes in `coalitions`. Rejects where they cannot be listed: that is never "none". */
export async function look(tools: Tools, coalitions: readonly string[]): Promise<{ own: string; pids: number[] }> {
  const [own, ...pids] = (await output(tools.perl, ['-e', LOOK, tools.ps, ...coalitions])).trim().split('\n')
  return { own: own!, pids: pids.map(Number) }
}

/**
 * Kill what is in a coalition, but `spare`, until a look finds nothing. Rejects when that cannot be said, and when a
 * process refuses its KILL, once all the others have got theirs. The look that is the `failures`th to fail is the last.
 */
export async function emptyCoalition(tools: Tools, coalition: string, spare?: number, failures = 1): Promise<void> {
  let until = Infinity
  let failed = 0
  for (;;) {
    // Only a look that starts after the wait says that a KILL did not help, however long a look takes.
    const asked = Date.now()
    let pids: number[]
    try {
      pids = (await look(tools, [coalition])).pids.filter((pid) => pid !== spare)
    } catch (error) {
      if (++failed >= failures) throw error
      await delay(AGAIN_MS)
      continue
    }
    if (!pids.length) return
    if (asked > until) throw new Error(`the processes ${pids.join(', ')} are still there after their KILL`)
    let refused: unknown
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') refused ??= error
      }
    }
    if (refused) throw refused
    until = Math.min(until, Date.now() + GONE_MS)
    await delay(10)
  }
}

export const domain = () => `user/${process.getuid!()}`

/**
 * Run a shell script in a session of its own: it goes on to its end when the caller, or the caller's group, is killed. So
 * it says nothing before it has done its work, and what it says may find no reader. `ended` rejects with what it said.
 */
export function apart(script: string, args: readonly string[]): { child: ChildProcess; ended: Promise<void> } {
  const child = spawn('/bin/sh', ['-c', script, 'system-job', ...args], { detached: true, stdio: 'pipe', cwd: '/', env: TOOL_ENV })
  for (const stream of child.stdio) stream?.on('error', () => {})
  let said = ''
  child.stderr!.on('data', (chunk) => {
    said += chunk
  })
  const ended = new Promise<void>((resolve, reject) => {
    const late = setTimeout(() => reject(new Error(`no end after ${TOOL_MS / 1000} s`)), TOOL_MS)
    child.on('error', (error) => {
      clearTimeout(late)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(late)
      if (code === 0) resolve()
      else reject(new Error(said.trim() || `exit status ${code}`))
    })
  })
  ended.catch(() => {})
  return { child, ended }
}

/**
 * launchctl says 3 or 113 of a job that is not there, and 36 or 37 of a removal that is still under way. The record goes
 * last, and only when the job is gone.
 */
const REMOVE = `
n=0
while said=$("$1" bootout "$2" 2>&1); code=$?; [ $code = 36 ] || [ $code = 37 ]; do
  [ $n -lt 100 ] || break
  n=$((n + 1)); sleep 0.1
done
rm -rf -- "$3"
case $code in 0|3|113) [ -z "$4" ] || rm -f -- "$4" "$4.new"; exit 0;; esac
[ -z "$said" ] || echo "$said" >&2
exit $code`

/** Remove a job, or find it removed, then its directory and the record that is named. Goes on when the caller is killed. */
export async function removeJob(tools: Tools, { label, directory }: Pick<Job, 'label' | 'directory'>, record = ''): Promise<void> {
  try {
    await apart(REMOVE, [tools.launchctl, `${domain()}/${label}`, directory, record]).ended
  } catch (error) {
    throw new Error(`${tools.launchctl} bootout failed: ${(error as Error).message}`)
  }
}

/** The start of the machine, by its own ID. `kern.boottime` moves when the clock is set, and a live job would then read as an old one. */
export async function bootSession(tools: Tools): Promise<string> {
  const id = (await output(tools.sysctl, ['-n', 'kern.bootsessionuuid'])).trim()
  if (!id) throw new Error(`${tools.sysctl} names no boot session`)
  return id
}

/** The files of an Attempt's jobs begin with its ID, so that even one that cannot be read is known to be its own. */
const prefix = (attempt: string) => {
  const id = encodeURIComponent(attempt)
  // A file name has at most 255 bytes, and the job's label follows. An encoded ID holds no `=`.
  return `${id.length <= 150 ? id : `${id.slice(0, 80)}=${createHash('sha256').update(id).digest('hex')}`}+`
}
export const recordPath = (records: string, attempt: string, label: string) => join(records, `${prefix(attempt)}${label}.json`)

/** The records that were named as unreadable: a settlement is asked for again every second. */
const named = new Set<string>()

export function recorded(records: string, attempt: string): { path: string; job: Job }[] {
  const reading = <T>(read: () => T, absent: T): T => {
    try {
      return read()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return absent
      throw error
    }
  }
  return reading(() => readdirSync(records), [])
    .filter((name) => name.startsWith(prefix(attempt)) && name.endsWith('.json'))
    .flatMap((name) => {
      const path = join(records, name)
      // One that its own job removed meanwhile is no longer there.
      try {
        return reading(() => [{ path, job: JSON.parse(readFileSync(path, 'utf8')) as Job }], [])
      } catch (error) {
        if (!named.has(path))
          process.stderr.write(`work: the job record ${path} cannot be read, so its Attempt is not settled and holds its Slot: ${(error as Error).message}\n`)
        named.add(path)
        throw error
      }
    })
}

/**
 * The processes with `mark` in their environment, which ps prints after the arguments. The mark can be an argument of
 * another process too, so it counts only where it is more often than in the arguments alone.
 */
async function marked(tools: Tools, mark: string): Promise<number[]> {
  const count = async (options: string) => {
    const found = new Map<number, number>()
    for (const line of (await output(tools.ps, [options, '-o', 'pid=', '-o', 'command='])).split('\n')) {
      const [, pid, text] = /^\s*(\d+) (.*)$/.exec(line) ?? []
      if (pid) found.set(Number(pid), text!.split(' ').filter((word) => word === mark).length)
    }
    if (!found.has(process.pid)) throw new Error(`${tools.ps} does not list this process`)
    return found
  }
  const all = await count('-axwwE')
  const holding = [...all].filter(([, times]) => times > 0)
  if (!holding.length) return []
  const inArguments = await count('-axww')
  return holding.filter(([pid, times]) => times > (inArguments.get(pid) ?? 0)).map(([pid]) => pid)
}

export function macos(given?: Settings): Platform {
  const settings = (): Settings => given ?? { tools: TOOLS, records: join(process.env.DSH_HOME ?? join(homedir(), '.system'), 'namespaces') }
  return {
    argv(argv, options) {
      const profile: Profile = options.find((option) => typeof option === 'object')?.profile ?? 'signals'
      return [
        process.execPath,
        PROGRAM,
        'outside',
        JSON.stringify({ ...settings(), profile, ...(options.includes('--die-with-parent') ? { parent: process.pid } : {}) }),
        ...argv,
      ]
    },
    // macOS has no /bin/true; the shell that runs the command has its own.
    trial: 'true',
    failure: 'no launchd job can be made for a command: a trial run failed',
    remedy:
      'Attempts and Checks run in one of their own, so the Host does not start: on macOS this user must be able to start a job with launchctl in its domain user/<uid>, and to run sandbox-exec, ps and perl (packages/runtime/docs/confinement-on-macos.md)',
    async processes(attempt, mark) {
      const { tools, records } = settings()
      try {
        // In this order: a job that is recorded after the marks were read is one of an outside part that was among them.
        const found = await marked(tools, mark)
        const jobs = recorded(records, attempt)
        if (!jobs.length) return found
        const boot = await bootSession(tools)
        const coalitions = jobs.flatMap(({ job }) => (job.boot === boot && job.coalition ? [job.coalition] : []))
        return [...new Set([...found, ...(coalitions.length ? (await look(tools, coalitions)).pids : [])])]
      } catch {
        return undefined
      }
    },
    async clear(attempt) {
      const { tools, records } = settings()
      try {
        const jobs = recorded(records, attempt)
        if (!jobs.length) return true
        const boot = await bootSession(tools)
        for (const { path, job } of jobs) {
          if (job.boot === boot) await removeJob(tools, job)
          rmSync(job.directory, { recursive: true, force: true })
          rmSync(path, { force: true })
        }
        return true
      } catch {
        return false
      }
    },
  }
}
