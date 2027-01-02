/**
 * MCP over HTTP, streamable HTTP, for the devices that settings name: those of the `mcp` row, and those of
 * `bin/gateway.ts`. Each request is judged by itself: it has to be under the path, where there is one, and to carry the
 * token of a device. It is then answered by the server made for that device, until the last day of the token is over: a
 * stream of events or a long wait is one request, and ends then.
 */
import crypto from 'node:crypto'
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createMcpHandler, type McpHttpHandler, type McpServer } from '@modelcontextprotocol/server'
import { today, type Entry } from './row.ts'

/** How often an open request is looked at, so that one on which nothing is sent ends too. */
const LOOK_MS = 5000

/**
 * The device whose token `header`, an `Authorization` header, carries. Every entry is compared, in a time that does not
 * depend on the token, so how long it takes says nothing of which matched.
 */
export function deviceOf<D extends Entry>(devices: D[], header: string | undefined, today: string): D | undefined {
  const token = /^Bearer +(\S+)$/i.exec(header ?? '')?.[1]
  if (token === undefined) return undefined
  const given = crypto.createHash('sha256').update(token).digest()
  let found: D | undefined
  for (const device of devices) if (crypto.timingSafeEqual(given, Buffer.from(device.token.slice('sha256:'.length), 'hex'))) found = device
  return found && today <= found.until ? found : undefined
}

/**
 * The request as the handler takes it. Neither the path nor the token goes on, so that nothing the handler says of a
 * request can hold either.
 */
function asFetch(request: IncomingMessage, response: ServerResponse): Request {
  const headers = new Headers()
  for (const [name, values] of Object.entries(request.headersDistinct)) if (name !== 'authorization') for (const value of values!) headers.append(name, value)
  const gone = new AbortController()
  response.once('close', () => gone.abort())
  const bodied = request.method !== 'GET' && request.method !== 'HEAD'
  return new Request('http://127.0.0.1/', {
    method: request.method!,
    headers,
    signal: gone.signal,
    ...(bodied ? { body: Readable.toWeb(request) as ReadableStream, duplex: 'half' } : {}),
  })
}

/** The HTTP server of `devices`, which answers only under `/<path>`, or everywhere without one. `serverOf` makes the MCP server that answers a device. */
export function createHttp<D extends Entry>(path: string | undefined, devices: D[], serverOf: (device: D) => McpServer): Server {
  const handlers = new Map<D, McpHttpHandler>(devices.map((device) => [device, createMcpHandler(() => serverOf(device))]))
  /** An answer with nothing in it, given before the body is read. */
  const refuse = (response: ServerResponse, status: number) =>
    void response.writeHead(status, { 'content-length': 0, connection: 'close', ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}) }).end()
  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = request.url ?? ''
    if (path !== undefined && url !== `/${path}` && !url.startsWith(`/${path}/`)) return refuse(response, 403)
    const device = deviceOf(devices, request.headers.authorization, today())
    if (!device) return refuse(response, 401)
    const isOver = () => today() > device.until
    // The end of the response ends what the handler does for it.
    const end = () => (response.headersSent ? response.destroy() : refuse(response, 401))
    const looking = setInterval(() => isOver() && end(), LOOK_MS)
    response.once('close', () => clearInterval(looking))
    const answered = await handlers.get(device)!.fetch(asFetch(request, response))
    if (isOver()) return void end()
    response.writeHead(answered.status, Object.fromEntries(answered.headers))
    if (!answered.body) return void response.end()
    await pipeline(
      Readable.fromWeb(answered.body as import('node:stream/web').ReadableStream),
      async function* (parts: AsyncIterable<Uint8Array>) {
        for await (const part of parts) {
          if (isOver()) throw new Error('the last day of the token is over')
          yield part
        }
      },
      response,
    )
  }
  return createHttpServer((request, response) => {
    // What fails here is this one request: a client that went away, or a request that no `Request` can hold.
    answer(request, response).catch(() => (response.headersSent ? response.destroy() : refuse(response, 500)))
  })
}
