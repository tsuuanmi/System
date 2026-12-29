/**
 * Stands in for `bin/changelog.ts`: it does what the file of its one argument says, and never calls GitHub. `standIn` makes a
 * page run it in place of that command.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

export interface How {
  /** What is printed; with `hang`, before the IDs are written. */
  out?: string
  /** Start a process of the group, write both IDs to `<file>.pids`, and do not end. */
  hang?: boolean
  /** Answer and end, with a process left that holds the output: of the group, or in one of its own. */
  leaves?: 'group' | 'escaped'
  /** Do not end on SIGTERM. */
  deaf?: boolean
  /** With `deaf`, printed on SIGTERM. */
  late?: string
  /** On SIGTERM write `<file>.term` and end, as a command that ends what it started does. */
  tidies?: boolean
}

/** What `--import` takes to load `script` into a page and to make it run this file with `file` for its Changelog. */
export const standIn = (file: string, script = '') =>
  `data:text/javascript,${encodeURIComponent(`import child from 'node:child_process'
  import { syncBuiltinESMExports } from 'node:module'
  const { spawn } = child
  child.spawn = (program, args, options) =>
    spawn(program, args[0].endsWith('changelog.ts') ? ${JSON.stringify([import.meta.filename, file])} : args, options)
  syncBuiltinESMExports()
  ${script}`)}`

if (import.meta.main) {
  const file = process.argv[2]!
  const how = JSON.parse(readFileSync(file, 'utf8')) as How
  if (how.deaf) process.on('SIGTERM', () => process.stdout.write(how.late ?? ''))
  if (how.tidies)
    process.on('SIGTERM', () => {
      writeFileSync(`${file}.term`, '')
      process.exit()
    })
  if (how.hang) {
    process.stdout.write(how.out ?? '')
    const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); process.stdout.write('.'); setTimeout(() => {}, 600000)"], {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    await new Promise((resolve) => child.stdout.once('data', resolve))
    appendFileSync(`${file}.pids`, `${process.pid}\n${child.pid}\n`)
    await new Promise((resolve) => setTimeout(resolve, 600_000))
  }
  if (how.leaves) {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'inherit', detached: how.leaves === 'escaped' })
    appendFileSync(`${file}.pids`, `${child.pid}\n`)
    child.unref()
  }
  process.stdout.write(how.out ?? '')
}
