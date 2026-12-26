/**
 * The MCP route over HTTP, streamable HTTP, for the devices of the `mcp` row. Each request is judged by itself: it has
 * to be under the path that only the row and its command of `tailscale serve` are given, and to carry the token of a
 * device. It is then answered by the server that the mode of that device has on stdio.
 */
import crypto from 'node:crypto'
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server'
import type { Device } from './row.ts'
import { createServer, type CallHost } from './index.ts'

/**
 * The device whose token `header`, an `Authorization` header, carries. Every entry is compared, in a time that does not
 * depend on the token, so how long it takes says nothing of which matched.
 */
export function deviceOf(devices: Device[], header: string | undefined, today: string): Device | undefined {
  const token = /^Bearer +(\S+)$/i.exec(header ?? '')?.[1]
  if (token === undefined) return undefined
  const given = crypto.createHash('sha256').update(token).digest()
  let found: Device | undefined
  for (const device of devices) if (crypto.timingSafeEqual(given, Buffer.from(device.token.slice('sha256:'.length), 'hex'))) found = device
  return found && today <= found.until ? found : undefined
}

/** Today in the time zone of this process, which the row gives that of the Host. */
function today(): string {
  const now = new Date()
  const two = (part: number) => String(part).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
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
  return new Request('http://127.0.0.1/', { method: request.method!, headers, signal: gone.signal, ...(bodied ? { body: Readable.toWeb(request) as ReadableStream, duplex: 'half' } : {}) })
}

/** The HTTP server of `devices`, which answers only under `/<path>`. `callHost` gives how the Host is asked for one. */
export function createHttp(path: string, devices: Device[], callHost: (device: Device) => CallHost): Server {
  const handlers = new Map<Device, McpHttpHandler>(devices.map((device) => [device, createMcpHandler(() => createServer(callHost(device), device.mode))]))
  /** An answer with nothing in it, given before the body is read. */
  const refuse = (response: ServerResponse, status: number) =>
    void response.writeHead(status, { 'content-length': 0, connection: 'close', ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}) }).end()
  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = request.url ?? ''
    if (url !== `/${path}` && !url.startsWith(`/${path}/`)) return refuse(response, 403)
    const device = deviceOf(devices, request.headers.authorization, today())
    if (!device) return refuse(response, 401)
    const answered = await handlers.get(device)!.fetch(asFetch(request, response))
    response.writeHead(answered.status, Object.fromEntries(answered.headers))
    if (answered.body) await pipeline(Readable.fromWeb(answered.body as import('node:stream/web').ReadableStream), response)
    else response.end()
  }
  return createHttpServer((request, response) => {
    // What fails here is this one request: a client that went away, or a request that no `Request` can hold.
    answer(request, response).catch(() => (response.headersSent ? response.destroy() : refuse(response, 500)))
  })
}
