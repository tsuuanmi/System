/**
 * Loaded before the program of the other machine (`NODE_OPTIONS`): its `fetch` reaches the stand-in website at `WEBSITE`
 * and says where it comes from. What the process shows to others, its arguments and environment, goes to the file `SEEN`.
 * With `CRASH`, once the website has the turn, an error that quotes all that was sent is thrown outside the call that sent
 * it: from a timer, or as a rejection that nobody handles.
 */
import { appendFileSync } from 'node:fs'

const { fetch } = globalThis
let sent = ''
globalThis.fetch = async (input, init) => {
  const { pathname, search } = new URL(String(input))
  const headers = new Headers(init?.headers)
  headers.set('x-from', 'elsewhere')
  const response = await fetch(`${process.env.WEBSITE}${pathname}${search}`, { ...init, headers })
  // The login of the first call comes last: stderr is passed on from its end.
  sent = `${JSON.stringify([...headers])} ${String(init?.body)} ${sent}`
  if (!process.env.CRASH || !pathname.endsWith('/Chat')) return response
  const error = Object.assign(new Error('a stand-in crash'), { sent })
  if (process.env.CRASH === 'timer') setTimeout(() => { throw error })
  else Promise.reject(error)
  return new Promise(() => {})
}
appendFileSync(process.env.SEEN, `${JSON.stringify({ pid: process.pid, argv: process.argv, env: process.env })}\n`)
