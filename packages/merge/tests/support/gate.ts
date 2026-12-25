/** Stands in for the gate: the answer, the lines and the exit status of `packages/gate`, for one pull request of the state file. */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync } from 'node:fs'
import { readState, updateState } from '../../../work/tests/fixtures/ghstate.ts'

const file = process.env.GH_STATE!
const number = process.argv[2]!
const { gate, headRefOid } = readState(file).pulls[number]
appendFileSync(`${file}.gate`, `${number}\n`)
if (gate.hang) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit' })
  appendFileSync(`${file}.pids`, `${process.pid}\n${child.pid}\n`)
  await new Promise(done => setTimeout(done, 600_000))
}
// Held until the test releases it, or until its site is removed.
while (gate.hold && existsSync(file) && !existsSync(`${file}.release`)) await new Promise(done => setTimeout(done, 20))
if (gate.delay) await new Promise(done => setTimeout(done, gate.delay))
// What someone else did while the gate ran.
if (gate.after) updateState(file, now => { Object.assign(now.pulls[number], gate.after) })
if (gate.dev) updateState(file, now => { now.dev = gate.dev })
if (gate.fails) {
  process.stderr.write(`gate: ${gate.fails}\n`)
  process.exitCode = 1
} else {
  process.stdout.write(`${[gate.answer, `pull request #${number} at ${headRefOid}`, ...gate.reasons].join('\n')}\n`)
  process.exitCode = ({ merge: 0, 'not-yet': 3, ask: 4 } as Record<string, number>)[gate.answer] ?? 0
}
