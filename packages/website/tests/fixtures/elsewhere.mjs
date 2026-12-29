/**
 * Loaded before the program of the other machine (`NODE_OPTIONS`): its `fetch` reaches the stand-in website at `WEBSITE`
 * and says where it comes from. What the process shows to others, its arguments and environment, goes to the file `SEEN`.
 * The file `SEEN`.read says that the program has read the start of an answer of ChatGPT. A turn that is ended there is told to
 * the website as a request of `/stopped`, and with `DEAF` it goes on all the same.
 * With `CRASH`, once the website has the turn, an error that quotes all that was sent is thrown outside the call that sent
 * it: from a timer, or as a rejection that nobody handles.
 */
import { appendFileSync, writeFileSync } from 'node:fs'

const { fetch } = globalThis
let sent = ''

/** `response`, which makes `SEEN`.read when the program asks for more after it was given the conversation's ID, so it has read that. */
function watched(response) {
  const reader = response.body.getReader()
  let given = ''
  return new Response(
    new ReadableStream(
      {
        async pull(controller) {
          if (given.includes('"c_standin"')) writeFileSync(`${process.env.SEEN}.read`, '')
          const { done, value } = await reader.read()
          if (done) return controller.close()
          given += Buffer.from(value).toString('latin1')
          controller.enqueue(value)
        },
        cancel: (reason) => reader.cancel(reason),
      },
      { highWaterMark: 0 },
    ),
    response,
  )
}

globalThis.fetch = async (input, init) => {
  const { pathname, search } = new URL(String(input))
  const headers = new Headers(init?.headers)
  headers.set('x-from', 'elsewhere')
  const turn = pathname === '/backend-api/f/conversation'
  if (turn) init.signal.addEventListener('abort', () => fetch(`${process.env.WEBSITE}/stopped`, { headers }).catch(() => {}))
  const signal = turn && process.env.DEAF ? undefined : init?.signal
  const response = await fetch(`${process.env.WEBSITE}${pathname}${search}`, { ...init, headers, signal })
  // The login of the first call comes last: stderr is passed on from its end.
  sent = `${JSON.stringify([...headers])} ${String(init?.body)} ${sent}`
  if (!turn) return response
  if (!process.env.CRASH) return watched(response)
  const error = Object.assign(new Error('a stand-in crash'), { sent })
  if (process.env.CRASH === 'timer')
    setTimeout(() => {
      throw error
    })
  else Promise.reject(error)
  return new Promise(() => {})
}
appendFileSync(process.env.SEEN, `${JSON.stringify({ pid: process.pid, argv: process.argv, env: process.env })}\n`)
