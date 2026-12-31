/**
 * The wiring of a stand-in `gh` that a program which runs already answers: `gh` is a small shell script that hands each call
 * over, so a call starts no Node program. While the process that answers is held, no call is answered.
 */
import { execFileSync } from 'node:child_process'
import { closeSync, constants, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'

export interface Call {
  args: string[]
  /** The values of the variables that `writeGh` was told to hand over. */
  given: string[]
  /** The process of the call. */
  pid: number
  /** What the call read from its standard input, which it does when an argument is `-`. */
  input(): string
}
/** What a call ends with: its output and status, or `real`, which runs the program that `writeGh` was given. */
export interface Answer {
  out?: string
  err?: string
  status: number | 'real'
}

/**
 * Writes the script as `program`; its calls arrive in the directory `calls`, which is made. The files of a call are named by
 * its process, whose ID an earlier call may have had. Its pipe is made first and held open for both ends, so that no answer
 * comes before its reader. `real` is the start of a shell command, which gets the arguments and the input of the call.
 */
export function writeGh(program: string, calls: string, { env = [] as string[], real = 'false' } = {}): void {
  mkdirSync(calls, { recursive: true })
  execFileSync('mkfifo', [join(calls, 'new')])
  writeFileSync(
    program,
    `#!/bin/sh
call='${calls}'/$$
rm -f "$call" && mkfifo "$call" && exec 3<>"$call" || exit 1
printf '%s\\0' ${env.map((name) => `"$${name}" `).join('')}"$@" > "$call.args"
case " $* " in *' - '*) cat > "$call.in";; *) : > "$call.in";; esac
echo "$$" > '${calls}/new'
read -r status <&3
[ "$status" = real ] && exec ${real} "$@" < "$call.in"
cat "$call.out"
cat "$call.err" >&2
exit "$status"
`,
    { mode: 0o755 },
  )
}

/** Answers each call that arrives in `calls`; the first `env` values of a call are its variables. One given no answer gets none. */
export function answerCalls(calls: string, answer: (call: Call) => Answer | undefined | Promise<Answer | undefined>, env = 0): Socket {
  const reply = async (call: string) => {
    const all = readFileSync(`${call}.args`, 'utf8').split('\0').slice(0, -1)
    const input = () => readFileSync(`${call}.in`, 'utf8')
    const got = await Promise.resolve()
      .then(() => answer({ given: all.slice(0, env), args: all.slice(env), pid: Number(basename(call)), input }))
      .catch((error: Error): Answer => ({ err: `${error.stack}\n`, status: 1 }))
    if (!got) return
    writeFileSync(`${call}.out`, got.out ?? '')
    writeFileSync(`${call}.err`, got.err ?? '')
    const pipe = openSync(call, constants.O_WRONLY | constants.O_NONBLOCK)
    try {
      writeFileSync(pipe, `${got.status}\n`)
    } finally {
      closeSync(pipe)
    }
  }
  // Open for both ends, so that it does not end between two calls.
  const heard = new Socket({ fd: openSync(join(calls, 'new'), constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
  createInterface({ input: heard }).on('line', (pid) => {
    reply(join(calls, pid)).catch((error: NodeJS.ErrnoException) => {
      // The command ended this call, so that nobody reads, or the test is over and its files are gone.
      if (error.code !== 'ENXIO' && error.code !== 'ENOENT') throw error
    })
  })
  return heard
}
