/**
 * The stand-in git host answered in the process of the test: `gh` is a small shell script that hands each call over to
 * [gh.mjs](../fixtures/gh.mjs), so a call starts no Node program. While this process is held, no call is answered.
 * The modes `hang` and `crash-create`, which hold a call or end its parent, are for the program itself (`throughProgram`): here the call fails and says so.
 */
import { execFileSync } from 'node:child_process'
import { closeSync, constants, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
// @ts-expect-error: a program of plain JavaScript.
import { gh } from '../fixtures/gh.mjs'
import { readState } from '../fixtures/ghstate.ts'
import { home, scratch } from './work-host.ts'

/** The files of a call are named by its process, whose ID an earlier call may have had. Its pipe is held open for both ends, so that no answer comes before its reader. */
const script = (calls: string) => `#!/bin/sh
call='${calls}'/$$
rm -f "$call" && mkfifo "$call" && exec 3<>"$call" || exit 1
printf '%s\\0' "$PATH" "$HOME" "$FAKE_GH_STATE" "$@" > "$call.args"
case " $* " in *' - '*) cat > "$call.in";; *) : > "$call.in";; esac
echo "$$" > '${calls}/new'
read -r status <&3
cat "$call.out"
cat "$call.err" >&2
exit "$status"
`

async function answer(call: string): Promise<void> {
  // One that the Host ended before its turn changes nothing any more.
  try {
    process.kill(Number(basename(call)), 0)
  } catch {
    return
  }
  const [path, own, state, ...args] = readFileSync(`${call}.args`, 'utf8').split('\0').slice(0, -1)
  const { mode } = readState(state!)
  const { out, err, status } = ['hang', 'crash-create'].includes(mode)
    ? { out: '', err: `the mode ${mode} of the stand-in gh needs the program: throughProgram\n`, status: 1 }
    : await gh(args, { ...process.env, PATH: path, HOME: own, FAKE_GH_STATE: state }, () => readFileSync(`${call}.in`, 'utf8')).catch((error: Error) => ({
        out: '',
        err: `${error.stack}\n`,
        status: 1,
      }))
  writeFileSync(`${call}.out`, out)
  writeFileSync(`${call}.err`, err)
  // The caller can have been ended meanwhile: then nobody reads, and the pipe has no other end.
  let pipe: number
  try {
    pipe = openSync(call, constants.O_WRONLY | constants.O_NONBLOCK)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENXIO') return
    throw error
  }
  try {
    writeFileSync(pipe, `${status}\n`)
  } finally {
    closeSync(pipe)
  }
}

let answering = false
/** Puts it in the place of the program that `gitHost` made, once for the file. */
export function answerHere(): void {
  if (answering) return
  answering = true
  const calls = mkdtempSync(join(scratch, 'gh-'))
  execFileSync('mkfifo', [join(calls, 'new')])
  const program = join(home, 'bin', 'gh')
  // A link to the program itself, which a write would follow.
  rmSync(program)
  writeFileSync(program, script(calls), { mode: 0o755 })
  // Open for both ends, so that it does not end between two calls.
  const heard = new Socket({ fd: openSync(join(calls, 'new'), constants.O_RDWR | constants.O_NONBLOCK), readable: true, writable: false })
  heard.unref()
  createInterface({ input: heard }).on('line', (pid) => {
    void answer(join(calls, pid))
  })
}

/** A PATH on which `gh` is the program itself, for what only a process of its own shows, also after `answerHere`. */
export function programPath(): string {
  const bin = mkdtempSync(join(scratch, 'gh-program-'))
  symlinkSync(resolve(import.meta.dirname, '../fixtures/gh.mjs'), join(bin, 'gh'))
  return `${bin}:${process.env.PATH}`
}

/** Runs `use` while the Host finds the program itself. */
export async function throughProgram<T>(use: () => Promise<T>): Promise<T> {
  const path = process.env.PATH
  process.env.PATH = programPath()
  try {
    return await use()
  } finally {
    process.env.PATH = path
  }
}
