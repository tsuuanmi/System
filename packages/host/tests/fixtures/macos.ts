/**
 * Preloaded into a Host on Linux: `src/awake.ts`, and nothing else, reads `FAKE_PLATFORM` as its platform, and a start of
 * macOS's caffeinate from anywhere in the process runs the stand-in `FAKE_CAFFEINATE` instead. That start is noted in
 * `<FAKE_CAFFEINATE>.asked` before it returns, so a test sees it without a wait.
 */
import childProcess from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const platform = process.platform
Object.defineProperty(process, 'platform', { get: () => (new Error().stack?.includes('/src/awake.ts') ? process.env.FAKE_PLATFORM : platform) })
const spawn = childProcess.spawn as (command: string, ...rest: unknown[]) => unknown
childProcess.spawn = ((command: string, ...rest: unknown[]) => {
  if (command !== '/usr/bin/caffeinate') return spawn(command, ...rest)
  writeFileSync(`${process.env.FAKE_CAFFEINATE}.asked`, '')
  return spawn(process.env.FAKE_CAFFEINATE!, ...rest)
}) as typeof childProcess.spawn
syncBuiltinESMExports()
