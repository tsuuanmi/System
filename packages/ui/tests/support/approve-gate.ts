/** Stands in for the gate: the answer, the lines and the exit status of `packages/gate`, from the state file of the `gh` stand-in. */
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { readState, updateState } from '../../../work/tests/fixtures/ghstate.ts'

const file = process.env.GH_STATE!
const { gate, pull } = readState(file)
appendFileSync(`${file}.gate`, `${JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() })}\n`)
const left = () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit' })
  appendFileSync(`${file}.pids`, `${child.pid}\n`)
  child.unref()
}
if (gate.merges) updateState(file, now => { now.pull.state = 'MERGED' })
if (gate.closes) updateState(file, now => { now.pull.state = 'CLOSED' })
if (gate.hang) {
  appendFileSync(`${file}.pids`, `${process.pid}\n`)
  left()
  await new Promise(done => setTimeout(done, 600_000))
}
if (gate.leaves) left()
if (gate.escapes) {
  // In a group of its own, holding the pipes of the gate.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit', detached: true })
  appendFileSync(`${file}.pids`, `${child.pid}\n`)
  child.unref()
}
if (gate.delay) await new Promise(done => setTimeout(done, gate.delay))
if (gate.move) updateState(file, now => { now.pull.headRefOid = gate.move })
if (gate.floods) process.stdout.write('met: x\n'.repeat(1_000_000))
if (gate.fails) {
  process.stderr.write(`gate: ${gate.fails}\n`)
  process.exitCode = 1
} else {
  process.stdout.write(`${[gate.answer, `pull request #${gate.number ?? process.argv[2]} at ${gate.head ?? pull.headRefOid}`, ...gate.reasons].join('\n')}\n`)
  process.exitCode = gate.status ?? ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[gate.answer] ?? 0
}
