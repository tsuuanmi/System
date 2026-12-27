/**
 * A quick stand-in for `ssh`: a call starts a shell and not two Node programs. The shell hands it to the process of the test, which
 * carries it out on the machine of that destination. What only a real process shows, such as the end of the program and what it
 * leaves in its session, the stand-in of `packages/work/tests/fixtures/ssh.mjs` shows.
 */
import { execFileSync, fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, constants, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { Socket } from 'node:net'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

/** `down`: the request does not arrive. `lost`: it does, and its answer does not come back. `hang`: neither, and the call does not end. */
type Fault = 'down' | 'lost' | 'hang' | { answer: string } | { patch: object }
/** For each request a fault of every call, or a list, one for each call in turn. */
export type Faults = Record<string, Fault | readonly Fault[]>

const program = pathToFileURL(resolve(import.meta.dirname, '..', '..', 'bin', 'check-machine.ts')).href

/** A machine of which `home` is the home. It starts at the first call. */
export class Machine {
  faults: Faults = {}
  /** The requests that came through ssh. */
  calls: string[] = []
  readonly #home: string
  #child: ChildProcess | undefined
  #asked = 0
  constructor(home: string) { this.#home = home }

  /** What the program answers to `input`. */
  async ask(input: string, path: string): Promise<string> {
    const child = (this.#child ??= fork(join(import.meta.dirname, '..', 'fixtures', 'machine.ts'), { env: { PATH: path, HOME: this.#home }, execArgv: [] }).setMaxListeners(0))
    const id = ++this.#asked
    return new Promise((done, fail) => {
      child.on('message', function heard(said: { id: number; error?: string; answer: string }) {
        if (said.id !== id) return
        child.off('message', heard)
        said.error === undefined ? done(said.answer) : fail(new Error(said.error))
      })
      child.send({ id, program, path, input })
    })
  }

  /** The output of a call through ssh; undefined when the connection failed. */
  async call(input: string, path: string): Promise<string | undefined> {
    const { request } = JSON.parse(input) as { request: string }
    const planned = this.faults[request]
    const fault = Array.isArray(planned) ? planned[this.calls.filter((call) => call === request).length] as Fault | undefined : planned as Fault | undefined
    this.calls.push(request)
    if (fault === 'down') return undefined
    if (fault === 'hang') return new Promise(() => {})
    if (typeof fault === 'object' && 'answer' in fault) return fault.answer
    const answer = await this.ask(input, path)
    if (fault === 'lost') return undefined
    return fault ? JSON.stringify(merge(JSON.parse(answer), fault.patch)) : answer
  }

  async end(): Promise<void> {
    if (!this.#child || this.#child.exitCode !== null || this.#child.signalCode !== null) return
    const ended = once(this.#child, 'exit')
    if (this.#child.connected) this.#child.disconnect()
    await ended
  }
}

function merge(value: any, patch: object): any {
  for (const [key, change] of Object.entries(patch)) value[key] = change && typeof change === 'object' && value[key] ? merge(value[key], change) : change
  return value
}

/** Puts `ssh` into the directory `bin`, for the destinations of `machines`. The result ends the answers. */
export function standIn(bin: string, machines: Map<string, Machine>): () => void {
  const calls = join(bin, 'calls')
  execFileSync('mkfifo', [calls])
  // Its own pipe is open before the call is handed over, so the status cannot be missed.
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh
call=$(mktemp -d '${bin}/call-XXXXXXXX') && mkfifo "$call/status" && exec 3<>"$call/status" || exit 1
printf '%s\\n' "$PATH" "$@" > "$call/args"
cat > "$call/input"
echo "$call" > '${calls}'
read -r status <&3
cat "$call/out"
rm -r "$call"
exit "$status"
`, { mode: 0o755 })
  const handed = new Socket({ fd: openSync(calls, constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
  createInterface({ input: handed }).on('line', async (call) => {
    const [path, ...args] = readFileSync(join(call, 'args'), 'utf8').split('\n').slice(0, -1)
    const [dashes, destination] = args.slice(-3)
    // As ssh does for a name that it cannot resolve. An error of the program is its own exit status.
    const machine = dashes === '--' ? machines.get(destination!) : undefined
    let status = 255
    let answer: string | undefined
    try {
      answer = await machine?.call(readFileSync(join(call, 'input'), 'utf8'), path!.split(':').filter((entry) => entry !== bin).join(':'))
      if (answer !== undefined) status = 0
    } catch (error) {
      process.stderr.write(`${(error as Error).message}\n`)
      status = 1
    }
    writeFileSync(join(call, 'out'), answer ?? '')
    // Opened for both, the pipe of a call that was killed blocks nobody.
    const pipe = openSync(join(call, 'status'), 'r+')
    writeSync(pipe, `${status}\n`)
    closeSync(pipe)
  })
  return () => void handed.destroy()
}
