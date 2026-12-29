/**
 * A quick stand-in for `ssh`: a call starts a shell and not two Node programs. The shell hands it to the process of the test, which
 * carries it out on the machine of that destination. It refuses what `packages/work/tests/fixtures/ssh.mjs` refuses. That one
 * shows what only a real process does: how the program ends, and what it leaves in its session.
 */
import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, constants, existsSync, openSync, readFileSync, realpathSync, writeFileSync, writeSync } from 'node:fs'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

/**
 * `down`: the request does not arrive. `lost`: it does, and its answer does not come back. `hang`: neither, and the call does not
 * end. `long`: so many bytes come, and the call does not end.
 */
type Fault = 'down' | 'lost' | 'hang' | { long: number } | { answer: string } | { patch: object }
/** For each request a fault of every call, or a list, one for each call in turn. */
export type Faults = Record<string, Fault | readonly Fault[]>
/** What a call prints and its exit status. With `held` it does not end after that. */
interface Said {
  status: number
  answer?: string
  error?: string
  held?: true
}

/** A machine of which `home` is the home. */
export class Machine {
  faults: Faults = {}
  /** The requests that came through ssh. */
  calls: string[] = []
  readonly #home: string
  readonly #started: ChildProcess[] = []
  /** Those without a call. Calls at the same time are processes of their own. */
  readonly #idle: ChildProcess[] = []
  constructor(home: string) {
    this.#home = home
  }

  /** What `program` does with `input`. */
  async ask(program: string, args: string[], input: string, path: string): Promise<Said> {
    let child = this.#idle.pop()
    if (!child)
      this.#started.push((child = fork(join(import.meta.dirname, '..', 'fixtures', 'machine.ts'), { env: { PATH: path, HOME: this.#home }, execArgv: [] })))
    const said = await new Promise<Said>((done) => {
      const ended = (code: number | null, signal: string | null) =>
        done({ status: code || 255, error: `the program ended without an answer: ${signal ?? `exit status ${code}`}\n` })
      child.once('exit', ended).once('message', (answer: Said) => {
        child.off('exit', ended)
        this.#idle.push(child)
        done(answer)
      })
      child.send({ program, args, path, input }, (error) => error && done({ status: 255, error: `${error.message}\n` }))
    })
    return said
  }

  /** A call through ssh, of the command line that the shell there read as `words`. */
  async call([node, program, ...args]: string[], input: string, path: string): Promise<Said> {
    if (!node || !program || !existsSync(node) || realpathSync(node) !== realpathSync(process.execPath)) return { status: 127, error: `${node}: not found\n` }
    const { request } = JSON.parse(input) as { request: string }
    const planned = this.faults[request]
    const fault = Array.isArray(planned) ? (planned[this.calls.filter((call) => call === request).length] as Fault | undefined) : (planned as Fault | undefined)
    this.calls.push(request)
    if (fault === 'down') return { status: 255, error: 'connection refused\n' }
    if (fault === 'hang') return { status: 255, held: true }
    if (typeof fault === 'object' && 'long' in fault) return { status: 0, answer: 'x'.repeat(fault.long), held: true }
    if (typeof fault === 'object' && 'answer' in fault) return { status: 0, answer: fault.answer }
    const said = await this.ask(program, args, input, path)
    if (fault === 'lost') return { status: 255, error: 'connection reset\n' }
    return fault ? { ...said, answer: JSON.stringify(merge(JSON.parse(said.answer!), fault.patch)) } : said
  }

  async end(): Promise<void> {
    await Promise.all(
      this.#started.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null) return
        const ended = once(child, 'exit')
        if (child.connected) child.disconnect()
        // One that is blocked does not hear it.
        const late = setTimeout(() => child.kill('SIGKILL'), 10_000)
        await ended
        clearTimeout(late)
      }),
    )
  }
}

function merge(value: any, patch: object): any {
  for (const [key, change] of Object.entries(patch)) value[key] = change && typeof change === 'object' && value[key] ? merge(value[key], change) : change
  return value
}

/** Why ssh, or a peer that the runner must not take, ends the call before anything runs there. */
function refusal(args: string[]): string | undefined {
  const rest = [...args]
  const options: Record<string, string> = {}
  for (let flag = rest.shift(); flag !== '--'; flag = rest.shift()) {
    if (flag === '-T') continue
    const [key, value] = flag === '-o' ? (rest.shift() ?? '').split('=') : []
    if (!key || !value) return `unknown option ${flag}`
    options[key] = value
  }
  if (options.BatchMode !== 'yes' || options.StrictHostKeyChecking !== 'yes' || options.ForwardAgent !== 'no' || options.GSSAPIDelegateCredentials !== 'no')
    return 'the options leave the peer unverified, may ask, or forward the agent or a ticket'
  if (!(Number(options.ConnectTimeout) > 0) || !(Number(options.ServerAliveInterval) > 0) || !(Number(options.ServerAliveCountMax) > 0))
    return 'no limit on connecting or on silence'
  if (rest.length !== 2 || !rest[1]) return 'not one destination and one command'
}

/** Puts `ssh` into the directory `bin`, for the destinations of `machines`. The result ends the answers. */
export function standIn(bin: string, machines: Map<string, Machine>): () => void {
  const calls = join(bin, 'calls')
  execFileSync('mkfifo', [calls])
  // Its own pipe is open before the call is handed over, so the status cannot be missed. A shell reads the command line, as there.
  writeFileSync(
    join(bin, 'ssh'),
    `#!/bin/sh
call=$(mktemp -d '${bin}/call-XXXXXXXX') && mkfifo "$call/status" && exec 3<>"$call/status" || exit 1
printf '%s\\n' "$PATH" "$@" > "$call/args"
for command; do :; done
/bin/sh -c "printf '%s\\n' \${command#exec }" > "$call/words"
cat > "$call/input"
echo "$call" > '${calls}'
read -r status held <&3
cat "$call/err" >&2
cat "$call/out"
rm -r "$call"
[ -z "$held" ] || exec sleep 600
exit "$status"
`,
    { mode: 0o755 },
  )
  const handed = new Socket({ fd: openSync(calls, constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
  createInterface({ input: handed }).on('line', async (call) => {
    const lines = (name: string) => readFileSync(join(call, name), 'utf8').split('\n').slice(0, -1)
    const [path, ...args] = lines('args')
    const machine = machines.get(args.at(-2)!)
    const refused = refusal(args) ?? (machine ? undefined : `could not resolve ${args.at(-2)}`)
    const {
      status,
      answer = '',
      error = '',
      held,
    } = refused
      ? ({ status: 255, error: `${refused}\n` } as Said)
      : await machine!.call(
          lines('words'),
          readFileSync(join(call, 'input'), 'utf8'),
          path!
            .split(':')
            .filter((entry) => entry !== bin)
            .join(':'),
        )
    writeFileSync(join(call, 'out'), answer)
    writeFileSync(join(call, 'err'), error)
    // Opened for both, the pipe of a call that was killed blocks nobody.
    const pipe = openSync(join(call, 'status'), 'r+')
    writeSync(pipe, `${status}${held ? ' held' : ''}\n`)
    closeSync(pipe)
  })
  return () => void handed.destroy()
}
