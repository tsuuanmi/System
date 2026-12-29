/**
 * What keeps the Host of a home serving, as far as `host update` asks it: which process it runs as the Host's main one,
 * and a restart. systemd's user manager on Linux, launchd on macOS.
 */

/** A pid, none (0), or unknown with what was said; `unnamed` when the service did answer, and its answer names no process. */
export type Main = { pid: number } | { unknown: string; unnamed?: true }

/** Whether something is so, or unknown with what was said. */
export type Known = boolean | { unknown: string }

export interface Service {
  /** What a message calls it. */
  name: string
  /** What an operator does with what `host unit` prints, so that it keeps the Host. */
  installed: string
  main(): Promise<Main>
  /** Ask for the Host to be started again from what it is configured to run; false when that could not be done, unknown when it is not known what to end, and nothing was. */
  restart(): Promise<Known>
  /** Why an update that got `said` for an answer changes nothing. */
  cannotAsk(said: string): string
  /** What is told when an update got `said` for an answer after it switched; a service without it tells only whether the Host answers. */
  lost?(said: string): string
}

/** What a service is reached through. */
export interface Given {
  /** Run a command and return its output; `missing` when the machine has no such command. */
  capture(command: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string; missing: boolean }>
  /** Run a command and show what it prints. */
  run(command: string, args: string[]): Promise<{ code: number | null }>
  /** `process.kill`: throws with `code` `ESRCH` when no process has the pid. */
  signal(pid: number, signal: NodeJS.Signals | 0): void
  sleep(ms: number): Promise<unknown>
}

export const serviceFor = (platform: NodeJS.Platform, given: Given): Service => (platform === 'darwin' ? launchd(given) : systemd(given))

function systemd({ capture, run }: Given): Service {
  return {
    name: 'the unit system-host',
    installed: 'the unit that `system unit` prints is installed and restarted',
    async main() {
      const show = await capture('systemctl', ['--user', 'show', 'system-host', '--property', 'MainPID', '--value'])
      if (show.missing) return { pid: 0 }
      const text = show.stdout.trim()
      if (show.code === 0 && /^\d+$/.test(text) && Number.isSafeInteger(Number(text))) return { pid: Number(text) }
      return { unknown: show.stderr.trim() || (show.code === 0 ? `it printed ${JSON.stringify(text.slice(-200))}` : `it exited ${show.code}`) }
    },
    restart: async () => (await run('systemctl', ['--user', 'restart', 'system-host'])).code === 0,
    cannotAsk: (said) =>
      `systemd's user manager could not be asked which process the unit system-host runs (systemctl said: ${said}); nothing was changed. Run the update from a login session of the user, or with XDG_RUNTIME_DIR set`,
  }
}

/** How long a process has to end after SIGTERM before it is killed: the `ExitTimeOut` of the job, which launchd applies only to a stop it makes itself. */
const EXIT_LIMIT_MS = 30_000
/** How long a restart asks for the pid of the process to end: longer than the job's `ThrottleInterval`, which launchd lets pass before it starts an ended job again. */
const PID_LIMIT_MS = 30_000

/**
 * launchd's job `system-host` in the system domain. Asking that domain to change a job needs root, so a restart ends the
 * job's process, which is the user's own, and launchd starts it again because the job has `KeepAlive`.
 */
function launchd({ capture, signal, sleep }: Given): Service {
  const unnamed = (said: string) => `launchd named no process of the job system-host (launchctl said: ${said})`
  // `launchctl print` is not an interface Apple promises: only its pid line is read, and its absence alone is never "no process".
  async function main(): Promise<Main> {
    const print = await capture('launchctl', ['print', 'system/system-host'])
    if (print.code !== 0) return { unknown: print.stderr.trim() || print.stdout.trim().slice(0, 300) || `it exited ${print.code}` }
    const pid = Number(/^\s*pid = (\d+)\s*$/m.exec(print.stdout)?.[1])
    if (Number.isSafeInteger(pid) && pid > 0) return { pid }
    return { unknown: `it printed no pid line: ${JSON.stringify(print.stdout.trim().slice(0, 300))}`, unnamed: true }
  }

  /** Send `name` to `pid` and wait for it to end: true once no process has the pid. */
  async function end(pid: number, name: NodeJS.Signals): Promise<boolean> {
    try {
      signal(pid, name)
      for (let waited = 0; waited < EXIT_LIMIT_MS; waited += 100) {
        signal(pid, 0)
        await sleep(100)
      }
      return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return true
      process.stderr.write(`host update: the process ${pid} could not be signalled: ${(error as Error).message}\n`)
      return false
    }
  }

  return {
    name: 'the launchd job system-host',
    installed: 'the property list that `system unit` prints is installed and loaded',
    main,
    async restart() {
      let now = await main()
      for (let waited = 0; 'unknown' in now && waited < PID_LIMIT_MS; waited += 500) {
        await sleep(500)
        now = await main()
      }
      if ('unknown' in now) return now
      return (await end(now.pid, 'SIGTERM')) || (await end(now.pid, 'SIGKILL'))
    },
    lost: unnamed,
    cannotAsk: (said) =>
      `${unnamed(said)}; nothing was changed. Load the property list that \`system unit\` prints, or stop the Host, and run the update again`,
  }
}
