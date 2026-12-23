/**
 * What stands for a process namespace on macOS, which has none: a launchd job for each command. The kernel puts all a job
 * starts in one coalition, which a process cannot leave by a fork, a session or an emptied environment. Removing a job
 * does not end its coalition, so whoever ends a command lists the coalition, kills, and looks again until it is empty.
 *
 * `../bin/macos-namespace.ts` runs the command. This file is what it shares with the Host: the programs of macOS, the look
 * at a coalition, the records in the Host home from which a later Host settles, and the settlement's part of the platform.
 */
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Platform } from './processes.ts'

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
export const TOOL_ENV = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' }
const TOOL_MS = 30_000
/** How long a coalition may take to be empty, and launchd to remove a job. */
const GONE_MS = 10_000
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

/** Run one of the programs. `code` is null when it did not run to an end of its own. */
export function run(file: string, args: readonly string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile(file, args, { env: TOOL_ENV, cwd: '/', timeout: TOOL_MS, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: !error ? 0 : typeof error.code === 'number' ? error.code : null, stdout, stderr: stderr.trim() || (typeof error?.code === 'number' ? `exit status ${error.code}` : error?.message ?? '') })
    })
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

/** Kill what is in a coalition, but `spare`, until a look finds nothing. Rejects when that cannot be said. */
export async function emptyCoalition(tools: Tools, coalition: string, spare?: number): Promise<void> {
  const until = Date.now() + GONE_MS
  for (;;) {
    const pids = (await look(tools, [coalition])).pids.filter(pid => pid !== spare)
    if (!pids.length) return
    if (Date.now() > until) throw new Error(`the processes ${pids.join(', ')} are still there after their KILL`)
    for (const pid of pids) {
      try { process.kill(pid, 'SIGKILL') }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error }
    }
    await delay(10)
  }
}

export const domain = () => `user/${process.getuid!()}`

/** Remove a job, or find it removed: launchctl says 3 or 113 of a job that is not there. */
export async function removeJob(tools: Tools, label: string): Promise<void> {
  const until = Date.now() + GONE_MS
  for (;;) {
    const { code, stderr } = await run(tools.launchctl, ['bootout', `${domain()}/${label}`])
    if (code === 0 || code === 3 || code === 113) return
    // 36 and 37 are of a removal that is still under way.
    if ((code !== 36 && code !== 37) || Date.now() > until) throw new Error(`${tools.launchctl} bootout failed: ${stderr}`)
    await delay(100)
  }
}

/** The start of the machine, by its own ID. `kern.boottime` moves when the clock is set, and a live job would then read as an old one. */
export async function bootSession(tools: Tools): Promise<string> {
  const id = (await output(tools.sysctl, ['-n', 'kern.bootsessionuuid'])).trim()
  if (!id) throw new Error(`${tools.sysctl} names no boot session`)
  return id
}

/** The files of an Attempt's jobs begin with its ID, so that even one that cannot be read is known to be its own. */
const prefix = (attempt: string) => `${encodeURIComponent(attempt)}+`
export const recordPath = (records: string, attempt: string, label: string) => join(records, `${prefix(attempt)}${label}.json`)

function recorded(records: string, attempt: string): { path: string; job: Job }[] {
  const reading = <T>(read: () => T, absent: T): T => {
    try { return read() }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return absent
      throw error
    }
  }
  return reading(() => readdirSync(records), [])
    .filter(name => name.startsWith(prefix(attempt)) && name.endsWith('.json'))
    .flatMap(name => {
      const path = join(records, name)
      // One that its own job removed meanwhile is no longer there.
      return reading(() => [{ path, job: JSON.parse(readFileSync(path, 'utf8')) as Job }], [])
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
      if (pid) found.set(Number(pid), text!.split(' ').filter(word => word === mark).length)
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
    argv: (argv, options) => [process.execPath, PROGRAM, 'outside', JSON.stringify({ ...settings(), dieWithParent: options.includes('--die-with-parent') }), ...argv],
    // macOS has no /bin/true; the shell that runs the command has its own.
    trial: 'true',
    failure: 'no launchd job can be made for a command: a trial run failed',
    remedy: 'Attempts and Checks run in one of their own, so the Host does not start: on macOS this user must be able to start a job with launchctl in its domain user/<uid>, and to run sandbox-exec, ps and perl (packages/runtime/README.md)',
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
      } catch { return undefined }
    },
    async clear(attempt) {
      const { tools, records } = settings()
      try {
        const jobs = recorded(records, attempt)
        if (!jobs.length) return true
        const boot = await bootSession(tools)
        for (const { path, job } of jobs) {
          if (job.boot === boot) await removeJob(tools, job.label)
          rmSync(job.directory, { recursive: true, force: true })
          rmSync(path, { force: true })
        }
        return true
      } catch { return false }
    },
  }
}
