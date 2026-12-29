/**
 * The two parts that run a command in a launchd job on macOS, for `../src/macos.ts`.
 *
 * outside <settings> <command...>   what a caller starts: it has the caller's directory, environment and streams.
 * inside <job>                      the process of the job, which starts the command and is not itself in its sandbox.
 *
 * They meet on four sockets in a private directory: one for each stream of the command, so that each has its own end and
 * its own backpressure, and `control`, which carries a line of JSON for each message. The environment holds logins, so it
 * goes over that socket and is in no file and no argument list. Whichever part is left when the other is gone ends the command.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { constants } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { apart, bootSession, domain, emptyCoalition, look, recordPath, removeJob, type Job, type Settings, type Tools } from '../src/macos.ts'
import { ATTEMPT_ENV, type Profile } from '../src/processes.ts'

/** `parent` is the process whose end is the end of the command, by the ID it gave: it can be gone before this part first looks. */
type Outside = Settings & { profile: Profile; parent?: number }
interface Inside {
  tools: Tools
  profile: Profile
  label: string
  directory: string
  record?: string
}
interface Command {
  argv: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  umask: number
}
type ToInside = { command: Command } | { signal: NodeJS.Signals }
type ToOutside = { coalition: string } | { status: number } | { failed: string }

const CHANNELS = ['control', 'stdin', 'stdout', 'stderr'] as const
/** The job is running and has answered, on a busy machine too; less than the caller's limit for a trial run. */
const START_MS = 20_000
/** As of a command a KILL ended: what a caller of bubblewrap sees when the first process of a namespace is killed. */
const LOST = 128 + constants.signals.SIGKILL
const NOT_RUN = 125
/** The looks that may fail after the command: one that passes later keeps its result. With the limit of a look, 92 s at most. */
const FAILED_LOOKS = 3

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))
const quiet = () => {}
const say = (socket: Socket, message: ToInside | ToOutside) => {
  if (socket.writable) socket.write(`${JSON.stringify(message)}\n`)
}
/** Hand on each whole line. What a writer that was killed left unfinished is none: it can be a part of the environment. */
const listen = (socket: Socket, take: (line: string) => void) => {
  let rest = ''
  socket
    .setEncoding('utf8')
    .on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      lines.forEach(take)
    })
    .resume()
}

/**
 * The profile `signals`, which every other begins with: the command signals its own children, escaped ones too, and nothing
 * else. ps and top are refused inside a sandbox, so they run outside it.
 */
const SIGNALS =
  '(version 1)(allow default)(deny signal)(allow signal (target same-sandbox))(allow process-exec (literal "/bin/ps") (literal "/usr/bin/top") (with no-sandbox))'

/**
 * The shell that waits for the command, for the exit status a process namespace gives: 128 and the number of a signal, 127
 * for a command that is not there. A signal to the group reaches it too; its trap keeps it waiting, and is not inherited.
 */
const FIRST = 'trap : HUP INT TERM; "$@"; exit $?'

/**
 * Makes the private directory and says so, then waits for the word to start the job. Without that word, because the outside
 * part was killed, or when launchd refuses the job, the directory and the record go. A job that is started when the outside
 * part is gone finds nobody at its sockets, and removes itself.
 */
const MAKE = `
trap : PIPE
umask 077
mkdir "$3" || exit
echo made
code=1 said=
if read -r word; then
  said=$("$1" bootstrap "$2" "$3/job.plist" 2>&1) && exit 0
  code=$?
fi
rm -rf -- "$3"
[ -z "$4" ] || rm -f -- "$4" "$4.new"
[ -z "$said" ] || echo "$said" >&2
exit $code`

const xml = (text: string) => text.replace(/[&<>]/g, (one) => `&#${one.charCodeAt(0)};`)

/**
 * The job. Background is the only session type a service of a user who never logged in may start. A job starts at a low
 * priority and with 256 open files; Interactive and the limit give a build what it has in a shell.
 */
const propertyList = (label: string, argv: string[], log: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>${argv.map((one) => `<string>${xml(one)}</string>`).join('')}</array>
  <key>LimitLoadToSessionType</key><string>Background</string>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>SoftResourceLimits</key><dict><key>NumberOfFiles</key><integer>10240</integer></dict>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`

async function outside({ tools, records, profile, parent }: Outside, argv: string[]): Promise<number> {
  let control: Socket | undefined
  let started = false
  let bootstrapped = false
  const early = Promise.withResolvers<never>()
  early.promise.catch(quiet)
  const forward = (signal: NodeJS.Signals) => {
    if (started) say(control!, { signal: parent ? 'SIGKILL' : signal })
    else early.reject(Object.assign(new Error(`ended by ${signal} before the command ran`), { status: 128 + constants.signals[signal] }))
  }
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.on(signal, () => forward(signal))
  if (parent) {
    const orphaned = () => {
      if (process.ppid !== parent) forward('SIGKILL')
    }
    orphaned()
    setInterval(orphaned, 250).unref()
  }

  const attempt = process.env[ATTEMPT_ENV]
  const id = randomUUID()
  const label = `system.${id}`
  // A socket's path has at most 103 bytes, and TMPDIR alone can take half of them.
  const directory = `/tmp/system-job-${id}`
  const log = join(directory, 'log')
  const record = attempt ? recordPath(records, attempt, label) : undefined
  const job: Job = { label, directory, boot: '' }
  const keep = () => {
    if (!record) return
    mkdirSync(records, { recursive: true, mode: 0o700 })
    // On the disk before it is renamed, so that a crash, of the machine too, leaves a whole one.
    writeFileSync(`${record}.new`, JSON.stringify(job), { mode: 0o600, flush: true })
    renameSync(`${record}.new`, record)
  }
  const maker = apart(MAKE, [tools.launchctl, domain(), directory, record ?? ''])

  const execute = async (): Promise<number> => {
    await Promise.race([once(maker.child.stdout!, 'data'), maker.ended])
    // Before the job is there: a later Host then finds it, whatever happens next.
    if (record) {
      job.boot = await bootSession(tools)
      keep()
    }
    const sockets = Promise.all(
      CHANNELS.map(async (channel) => {
        const server = createServer({ pauseOnConnect: true }).listen(join(directory, channel))
        const [socket] = (await once(server, 'connection')) as [Socket]
        server.close()
        return socket.on('error', quiet)
      }),
    )
    const inner: Inside = { tools, profile, label, directory, ...(record ? { record } : {}) }
    writeFileSync(join(directory, 'job.plist'), propertyList(label, [process.execPath, import.meta.filename, 'inside', JSON.stringify(inner)], log), {
      mode: 0o600,
    })
    const refused = (why: string) => {
      throw new Error(`${tools.launchctl} bootstrap failed: ${why}`)
    }
    // Asked here, because a shell has words of its own for a program that is not there.
    await access(tools.launchctl).catch((error) => refused(error.code))
    maker.child.stdin!.end('start\n')
    await maker.ended.catch((error) => refused(reason(error)))
    bootstrapped = true

    let slow: NodeJS.Timeout | undefined
    const late = new Promise<never>((_, reject) => {
      slow = setTimeout(
        () => reject(new Error(`the job did not answer within ${START_MS / 1000} s ${readFileSync(log, { encoding: 'utf8', flag: 'a+' }).trim()}`)),
        START_MS,
      )
    })
    late.catch(quiet)
    const [first, stdin, stdout, stderrOf] = (await Promise.race([sockets, early.promise, late])) as [Socket, Socket, Socket, Socket]
    control = first
    const greeting = Promise.withResolvers<ToOutside | undefined>()
    const final = Promise.withResolvers<ToOutside | undefined>()
    const awaited = [greeting, final]
    listen(control, (line) => awaited.shift()?.resolve(JSON.parse(line)))
    // A connection that is reset has no end of its own, but it closes.
    control.on('close', () => {
      for (const one of awaited) one.resolve(undefined)
    })
    const hello = await Promise.race([greeting.promise, early.promise, late])
    clearTimeout(slow)
    if (!hello || !('coalition' in hello))
      throw new Error(hello && 'failed' in hello ? hello.failed : `the job ended before the command ran ${readFileSync(log, 'utf8').trim()}`)
    job.coalition = hello.coalition
    keep()
    started = true
    say(control, { command: { argv, cwd: process.cwd(), env: process.env, umask: process.umask() } })

    pipeline(process.stdin, stdin).catch(quiet)
    // A stream its reader closed is closed to the command as well, which then ends as at any closed pipe.
    const drained = Promise.allSettled([pipeline(stdout, process.stdout, { end: false }), pipeline(stderrOf, process.stderr, { end: false })])
    const answer = await final.promise
    if (!answer) {
      // The inside part is gone, and with it whoever would end the rest.
      await emptyCoalition(tools, job.coalition)
      await drained
      return LOST
    }
    // Before the output, which a process that could not be ended may hold open for as long as it likes.
    if ('failed' in answer) throw new Error(answer.failed)
    await drained
    return (answer as { status: number }).status
  }

  let status: number
  let emptied = true
  try {
    status = await execute()
  } catch (error) {
    status = (error as { status?: number }).status ?? NOT_RUN
    process.stderr.write(`${reason(error)}\n`)
    if (job.coalition)
      await emptyCoalition(tools, job.coalition).catch(() => {
        emptied = false
      })
  }
  maker.child.stdin!.end()
  await maker.ended.catch(quiet)
  // The record stays with what could not be ended, for the settlement.
  await removeJob(tools, job, emptied ? record : undefined).catch((error) => {
    // Of a job that launchd refused, its refusal is what there is to say.
    if (bootstrapped) process.stderr.write(`${reason(error)}\n`)
  })
  return status
}

async function inside({ tools, profile, label, directory, record }: Inside): Promise<void> {
  let child: ChildProcess | undefined
  /** The command has ended and what it left was looked for. Nothing else looks meanwhile: a look would kill the perl of another. */
  let ended: Promise<unknown> | undefined
  let answered = false
  let leaving = false
  const running = () => child?.pid !== undefined && child.exitCode === null && child.signalCode === null
  const signalGroup = (signal: NodeJS.Signals) => {
    if (running())
      try {
        process.kill(-child!.pid!, signal)
      } catch {}
  }

  /**
   * The one end of this part without the outside part, whatever the cause: end the command, then the job, this process
   * with it. What cannot be ended keeps its record.
   */
  const leave = async () => {
    if (leaving) return
    leaving = true
    signalGroup('SIGKILL')
    let emptied = true
    try {
      if (child) {
        await ended
        await emptyCoalition(tools, (await look(tools, [])).own, process.pid)
      }
    } catch (error) {
      emptied = false
      process.stderr.write(`${reason(error)}\n`)
    }
    // launchd ends this process when it removes the job, so what asks for that goes on without it.
    void removeJob(tools, { label, directory }, emptied ? record : undefined)
    process.exit(0)
  }
  // A settlement sends TERM to all of the coalition. The command has its grace then, so its end is waited for as at any other.
  process.on('SIGTERM', () => {
    if (answered) process.exit(0)
    if (!child) void leave()
  })
  // Its kind only: node would print an error with the text it is about, and a line of the outside part holds logins.
  process.on('uncaughtException', (error) => {
    process.stderr.write(`the inside part met an error: ${(error as NodeJS.ErrnoException).code ?? error.name}\n`)
    void leave()
  })

  const open = async (channel: string) => {
    // Paused before it connects: nothing is read until it has a reader.
    const socket = connect(join(directory, channel)).pause()
    await once(socket, 'connect')
    return socket.on('error', quiet)
  }
  let sockets: Socket[]
  try {
    sockets = await Promise.all(CHANNELS.map(open))
  } catch {
    return leave()
  }
  const [control, stdin, stdout, stderr] = sockets as [Socket, Socket, Socket, Socket]
  control.on('close', () => void leave())

  const start = ({ argv, cwd, env, umask }: Command) => {
    process.umask(umask)
    const shell = ['/bin/sh', '-c', FIRST, 'system-command', ...argv]
    const [file, ...args] = profile === 'none' ? shell : [tools.sandboxExec, '-p', typeof profile === 'string' ? SIGNALS : SIGNALS + profile.rules, ...shell]
    const command = (child = spawn(file!, args, { cwd, env, detached: true, stdio: 'pipe' }))
    pipeline(stdin, command.stdin!).catch(quiet)
    const drained = Promise.allSettled([pipeline(command.stdout!, stdout), pipeline(command.stderr!, stderr)])
    const exited = Promise.withResolvers<number>()
    command.on('error', (error) => exited.reject(new Error(`${file} could not be run: ${error.message}`)))
    command.on('exit', (code, signal) => exited.resolve(code ?? 128 + constants.signals[signal!]))
    const emptied = exited.promise.then(async (status) => {
      await emptyCoalition(tools, own, process.pid, FAILED_LOOKS)
      return status
    })
    ended = emptied.catch(quiet)
    void (async () => {
      const status = await emptied
      // What held the streams has ended, so they end as soon as their reader has taken what is left in them.
      await drained
      return { status }
    })()
      .catch((error) => ({ failed: reason(error) }))
      .then((answer) => {
        if (leaving) return
        answered = true
        say(control, answer)
      })
  }

  let own: string
  try {
    own = (await look(tools, [])).own
  } catch (error) {
    say(control, { failed: reason(error) })
    control.resume()
    return
  }
  listen(control, (line) => {
    const message = JSON.parse(line) as ToInside
    if ('command' in message) return start(message.command)
    signalGroup(message.signal)
    // The command has ended and its reader does not take the rest: what an abort asks for is an end.
    if (!running()) for (const stream of [child?.stdout, child?.stderr]) stream?.destroy()
  })
  say(control, { coalition: own })
}

const [part, settings, ...argv] = process.argv.slice(2)
if (part === 'outside') {
  process.stdout.on('error', quiet)
  process.stderr.on('error', quiet)
  const status = await outside(JSON.parse(settings!), argv)
  // What was written may still be on its way to a slow reader.
  await Promise.all([process.stdout, process.stderr].map((stream) => new Promise((resolve) => stream.write('', resolve))))
  process.exit(status)
} else await inside(JSON.parse(settings!))
