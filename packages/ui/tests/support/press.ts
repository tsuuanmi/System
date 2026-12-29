/** A page on a port of its own, asked and pressed as the operator's browser does, and a Host for it to read. */
import { request as httpRequest, type OutgoingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'
import { createUi, type Options } from '../../src/server.ts'
import { hostStatus, researchList, status, workerList, workList, workShow } from './answers.ts'

export const LOGIN = 'a@example.com'
export const PAGE = 'machine.example.ts.net'
export const READER = { 'Tailscale-User-Login': LOGIN, Host: PAGE }
export const WRITER = { ...READER, 'X-Forwarded-Host': PAGE, Origin: `https://${PAGE}`, 'content-type': 'application/json' }
export const linux = { skip: process.platform !== 'linux' && 'a port writes on Linux alone' }

export const ask = (port: number, path: string, headers: OutgoingHttpHeaders, body?: string) =>
  new Promise<{ status: number; body: any }>((done, failed) => {
    httpRequest({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers, agent: false }, (answer) => {
      let text = ''
      answer
        .setEncoding('utf8')
        .on('data', (chunk) => (text += chunk))
        .on('end', () => done({ status: answer.statusCode!, body: text.startsWith('{') ? JSON.parse(text) : text }))
    })
      .on('error', failed)
      .end(body)
  })

/** The presses that are refused whatever they ask, from a page of this token: of another login, another site, a form, and another token. */
export const refusals = (token: string) =>
  [
    [{ ...WRITER, 'Tailscale-User-Login': 'b@example.com' }, 403, {}],
    [{ ...WRITER, Origin: 'https://other.example.ts.net' }, 403, {}],
    [{ ...WRITER, 'content-type': 'text/plain' }, 400, {}],
    [WRITER, 403, { token: 'x'.repeat(token.length) }],
  ] as const

/** A route to no Host. */
export const nowhere = () => ({
  ask: async () => {
    throw new Error('no Host')
  },
  close: async () => {},
})

/** A page, read once for its token, and its presses. */
export async function served(t: TestContext, options: Partial<Options>) {
  const ui = createUi({ open: nowhere, allow: LOGIN, ...options })
  await new Promise<void>((done) => ui.listen(0, '127.0.0.1', done))
  t.after(() => void ui.close())
  const port = (ui.address() as AddressInfo).port
  const token: string = (await ask(port, '/view.json', READER)).body.settings?.token
  const press = (body: object, headers: OutgoingHttpHeaders = WRITER) => ask(port, '/schedule', headers, JSON.stringify({ token, ...body }))
  return { port, token, press }
}

const answers: Record<string, () => unknown> = {
  status,
  'host.status': hostStatus,
  'worker.list': workerList,
  'research.list': researchList,
  'work.list': workList,
  'work.show': () => workShow('w', []),
  'todo.list': () => ({ project: 'shop', items: [], doneEarlier: 0 }),
}
/** What a Host that lists the Project shop answers. */
export const answered = async (op: string) => answers[op]!() as never
