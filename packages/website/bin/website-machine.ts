#!/usr/bin/env node
/**
 * The program on another machine that runs a website turn, or asks which email a login is signed in as, for a Host that
 * calls it over ssh (`../src/remote.ts`). It ends with its call and leaves nothing: no process, no file. The login comes on
 * stdin, and no message of an error it did not expect is passed on, because such a message can quote it: one that nothing
 * catches ends the program without a word.
 */
import { spec as chatgpt } from '../src/providers/chatgpt/index.ts'
import { spec as deepseek } from '../src/providers/deepseek/index.ts'
import { spec as gemini } from '../src/providers/gemini/index.ts'
import { spec as kimi } from '../src/providers/kimi/index.ts'
import { faultOf, hello, PARTING_MS, requestSchema, type Answer } from '../src/remote.ts'
import type { Kept, RowSpec } from '../src/row.ts'

/** Nothing tells the program that its connection has ended but a failed write, so it writes white space, which JSON allows, this often. */
const BEAT_MS = 1_000
/** How long a turn without a connection may still take to delete its chat, which has a limit of 10 s. */
const LOST_MS = 12_000
/** How long the program waits, from its start, to have its request and, for one that is no turn and no email question, to end. */
const REQUEST_MS = 30_000

const specs = Object.fromEntries([chatgpt, deepseek, gemini, kimi].map(spec => [spec.name, spec as unknown as RowSpec<{}>]))
const lost = new AbortController()

/**
 * Ends the program whatever it is doing. Its stdin may never end, and its last write never finishes when nobody reads it,
 * so this one timer runs from the start; a request with a limit moves it past that limit.
 */
const quit = () => process.exit(1)
let end = setTimeout(quit, REQUEST_MS)
// Node prints what nothing catches, from a timer, an event or a rejected promise, and the Host passes stderr on.
process.on('uncaughtException', quit)
// With `--unhandled-rejections=warn` a rejection is no uncaught exception, and Node prints one that has no handler.
process.on('unhandledRejection', quit)

async function answer(text: string): Promise<Answer[keyof Answer] | { refused: string }> {
  let given: unknown
  try { given = JSON.parse(text) } catch { return { refused: 'the request is not valid: it is no JSON' } }
  const parsed = requestSchema.safeParse(given)
  if (!parsed.success) return { refused: `the request is not valid: ${parsed.error.issues.map(({ path, code }) => `${path.join('.')} ${code}`).join('; ')}` }
  const request = parsed.data
  if (request.request === 'hello') return hello
  const spec = specs[request.row]
  if (!spec) return { refused: 'it runs no turn of that row' }
  const { account, credential, limitMs } = request
  clearTimeout(end)
  // A longer delay than Node's timers hold would fire at once.
  end = setTimeout(quit, Math.min(limitMs + PARTING_MS, 2 ** 31 - 1))
  const login = { http: fetch, account: account as never, credential, signal: AbortSignal.any([lost.signal, AbortSignal.timeout(limitMs)]) }
  if (request.request === 'email') {
    try { return { email: await spec.email?.(login) } } catch (error) { return { fault: faultOf(error) } }
  }
  const { mode, asksReport } = request
  const kept: Kept = { model: '', conversation: '', text: '', raw: '', secrets: [] }
  try {
    await spec.turn({ ...login, attempt: '', mode, text: request.text, asksReport, cancel: lost.signal, endsAt: performance.now() + limitMs }, kept)
    return { kept }
  } catch (error) { return { kept, fault: faultOf(error) } }
}

let text = ''
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
const beat = setInterval(() => process.stdout.write(' '), BEAT_MS)
process.stdout.on('error', () => {
  if (lost.signal.aborted) return
  clearInterval(beat)
  lost.abort()
  setTimeout(quit, LOST_MS)
})
const said = JSON.stringify(await answer(text).catch(() => ({ refused: 'it failed in a way it did not expect' })))
clearInterval(beat)
// A connection to the website that is kept open would hold the process.
process.stdout.write(`${said}\n`, () => process.exit())
