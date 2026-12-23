/**
 * Preloaded into a Host on Linux: `src/awake.ts`, and nothing else, reads `FAKE_PLATFORM` as its platform, and a start of
 * macOS's caffeinate from anywhere in the process runs the stand-in `FAKE_CAFFEINATE` instead.
 */
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'

const platform = process.platform
Object.defineProperty(process, 'platform', { get: () => (new Error().stack?.includes('/src/awake.ts') ? process.env.FAKE_PLATFORM : platform) })
const spawn = childProcess.spawn as (command: string, ...rest: unknown[]) => unknown
childProcess.spawn = ((command: string, ...rest: unknown[]) => spawn(command === '/usr/bin/caffeinate' ? process.env.FAKE_CAFFEINATE! : command, ...rest)) as typeof childProcess.spawn
syncBuiltinESMExports()
