/**
 * Loaded before the program of the other machine (`NODE_OPTIONS`): its `fetch` reaches the stand-in website at `WEBSITE`
 * and says where it comes from. What the process shows to others, its arguments and environment, goes to the file `SEEN`.
 */
import { appendFileSync } from 'node:fs'

const { fetch } = globalThis
globalThis.fetch = (input, init) => {
  const { pathname, search } = new URL(String(input))
  const headers = new Headers(init?.headers)
  headers.set('x-from', 'elsewhere')
  return fetch(`${process.env.WEBSITE}${pathname}${search}`, { ...init, headers })
}
appendFileSync(process.env.SEEN, `${JSON.stringify({ pid: process.pid, argv: process.argv, env: process.env })}\n`)
