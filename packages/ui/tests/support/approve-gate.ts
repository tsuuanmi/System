/**
 * Stands in for the gate: the answer, the lines and the exit status of `packages/gate`, from the state file beside the
 * checkout. It is a program, and `approve-stand-ins.ts` answers from it in the process of the test.
 */
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { readState, updateState } from '../../../work/tests/fixtures/ghstate.ts'
import type { Answer } from './approve-gh.ts'

/** The answer to one call from a directory. */
export function judged(cwd: string, args: string[]): Answer {
  const file = join(cwd, '..', 'gh.json')
  const { gate, pull } = readState(file)
  appendFileSync(`${file}.gate`, `${JSON.stringify({ args, cwd })}\n`)
  // What someone else did while the gate ran, which still names the head it read.
  updateState(file, (now) => {
    Object.assign(now.pull, now.onGate)
  })
  if (gate.fails) return { status: 1, out: '', err: `gate: ${gate.fails}\n` }
  const lines = [gate.answer, `pull request #${gate.number ?? args[0]} at ${gate.head ?? pull.headRefOid}`, ...gate.reasons]
  return { status: gate.status ?? ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[gate.answer] ?? 0, out: `${lines.join('\n')}\n`, err: '' }
}

if (import.meta.main) {
  const { status, out, err } = judged(process.cwd(), process.argv.slice(2))
  const file = join(process.cwd(), '..', 'gh.json')
  const { gate } = readState(file)
  const left = (detached = false) => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit', detached })
    appendFileSync(`${file}.pids`, `${child.pid}\n`)
    child.unref()
  }
  if (gate.hang) {
    appendFileSync(`${file}.pids`, `${process.pid}\n`)
    left()
    await new Promise((done) => setTimeout(done, 600_000))
  }
  if (gate.leaves) left()
  // In a group of its own, holding the pipes of the gate.
  if (gate.escapes) left(true)
  if (gate.delay) await new Promise((done) => setTimeout(done, gate.delay))
  if (gate.floods) process.stdout.write('met: x\n'.repeat(1_000_000))
  process.stderr.write(err)
  process.stdout.write(out)
  process.exitCode = status
}
