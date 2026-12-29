/**
 * Stands in for the command of `--approve`: it logs its line to `<file>.log` and answers as `<file>` says, by the verb of
 * the line, or by verb and number, such as `merge 42`, where the file has that. A second argument is the file to answer from
 * in place of `<file>`. It never calls GitHub or `ssh`.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { text } from 'node:stream/consumers'

export interface Part {
  /** What is printed. */
  out?: string
  err?: string
  status?: number
  /** Answer only once this file is there. */
  after?: string
  /** Start a process of the group, write both IDs to `<file>.pids`, and do not end. */
  hang?: boolean
  /** Answer and end, with a process left that holds the output: of the group, or in one of its own. */
  leaves?: 'group' | 'escaped'
  /** Do not end on SIGTERM. */
  deaf?: boolean
  /** On SIGTERM write `<file>.term` and end, as a command that ends what it started does. */
  tidies?: boolean
}

const file = process.argv[2]!
const line = await text(process.stdin)
// Read before the log says that it was asked: a test that sees the line may write the next answer at once.
const parts = JSON.parse(readFileSync(process.argv[3] ?? file, 'utf8')) as Record<string, Part>
appendFileSync(`${file}.log`, line)
appendFileSync(`${file}.env`, `${JSON.stringify(process.env)}\n`)
const { do: verb, number } = JSON.parse(line) as { do: string; number: number }
const part = parts[`${verb} ${number}`] ?? parts[verb]!
if (part.deaf) process.on('SIGTERM', () => {})
if (part.tidies)
  process.on('SIGTERM', () => {
    writeFileSync(`${file}.term`, '')
    process.exit()
  })
if (part.hang) {
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); process.stdout.write('.'); setTimeout(() => {}, 600000)"], {
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  await new Promise((resolve) => child.stdout.once('data', resolve))
  // Before the IDs: a test that sees them may end this process at once, and its answer is then given all the same.
  if (part.out) process.stdout.write(part.out)
  appendFileSync(`${file}.pids`, `${process.pid}\n${child.pid}\n`)
  await new Promise((resolve) => setTimeout(resolve, 600_000))
}
if (part.leaves) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit', detached: part.leaves === 'escaped' })
  appendFileSync(`${file}.pids`, `${child.pid}\n`)
  child.unref()
}
while (part.after && !existsSync(part.after)) await new Promise((resolve) => setTimeout(resolve, 20))
process.stderr.write(part.err ?? '')
process.stdout.write(part.out ?? '')
process.exitCode = part.status ?? 0
