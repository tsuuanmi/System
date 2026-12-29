/**
 * The program of `bin/gateway.ts`, for a machine without a Host: the devices of its settings get one tool, `model_ask`,
 * over HTTP, which passes a question to the model server on the same machine and returns the answer. It keeps no text:
 * what it writes of a question are sizes and the outcome, and the text of a fault is fixed.
 */
import { once } from 'node:events'
import { request, type IncomingMessage, type Server } from 'node:http'
import { BlockList, isIP } from 'node:net'
import { McpServer } from '@modelcontextprotocol/server'
import { isPort, isSettings } from '@system/ui/beside'
import { z } from 'zod'
import { createHttp } from './http.ts'
import { advertised } from './index.ts'
import { devicesOf, type Entry, type Own } from './row.ts'

const TOOL = 'model_ask'
/** The most tokens that a question may ask for. */
const MOST_TOKENS = 8192
/** The longest that a question may take. */
const LIMIT_MS = 10 * 60_000
/** The longest answer of the model server that is read. */
const MOST_BYTES = 4 * 1024 * 1024

/** An entry of the settings. Its `tools` say what it may use; there is one tool, so an entry that fits may use it. */
export interface Caller extends Entry {
  tools: (typeof TOOL)[]
}

export interface Settings {
  listen: { address: string; port: number }
  /** The address of the model server, as `http://127.0.0.1:8080`. */
  model: string
  devices: Caller[]
}

const OWN: Own = {
  tools: { rule: `is a list of ${TOOL} and nothing else`, fits: (value) => Array.isArray(value) && value.length > 0 && value.every((tool) => tool === TOOL) },
}

// A list compares addresses and not their texts, and an IPv4 address written as one of IPv6 with its own.
const everybody = new BlockList()
everybody.addAddress('0.0.0.0')
everybody.addAddress('::', 'ipv6')
const loopback = new BlockList()
loopback.addSubnet('127.0.0.0', 8)
loopback.addAddress('::1', 'ipv6')
const isIn = (list: BlockList, address: string) => list.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')

/** Whether `value` is the address of a server on loopback, by its IP address: a name can be given another one. */
function isLocal(value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const { href, protocol, host, hostname } = new URL(value)
  const address = hostname.replace(/^\[|\]$/g, '')
  return protocol === 'http:' && href === `http://${host}/` && isIP(address) !== 0 && isIn(loopback, address)
}

/** The settings in `raw`. It throws for what does not fit, and never repeats a value, nor a key that it does not know. */
export function settingsOf(raw: unknown): Settings {
  const refuse = (why: string) => new Error(why)
  if (!isSettings(raw)) throw refuse('the file holds no list of settings')
  if (Object.keys(raw).some((key) => !['listen', 'model', 'devices'].includes(key))) throw refuse('it has a setting that is not listen, model or devices')
  const { listen, model } = raw
  if (!isSettings(listen)) throw refuse('listen is an address and a port')
  if (Object.keys(listen).some((key) => key !== 'address' && key !== 'port')) throw refuse('listen has a setting that is not address or port')
  const { address, port } = listen
  if (typeof address !== 'string' || isIP(address) === 0 || isIn(everybody, address))
    throw refuse('listen.address is one IP address of this machine, not one that listens for everybody')
  if (port !== 0 && !isPort(port)) throw refuse('listen.port is a whole number from 0 to 65535')
  if (!isLocal(model)) throw refuse('model is the address of a server on loopback with nothing after its port, as http://127.0.0.1:8080')
  return { listen: { address, port }, model, devices: devicesOf<Caller>(raw.devices, OWN, refuse) }
}

const question = z.strictObject({
  system: z.string().describe('What the model is told to do, as its system message.'),
  prompt: z.string().describe('The question with every text it is about: the model sees nothing else and remembers no earlier call.'),
  max_tokens: z.int().min(1).max(MOST_TOKENS).describe('The most tokens the answer may have.'),
})
const answer = z.object({
  text: z.string().describe('The answer.'),
  model: z.string().describe('The model, as its server names it.'),
  finish: z.string().describe('Why the answer ended, as the model server says it: stop for a whole answer, length for one cut at the limit.'),
})
type Answer = z.infer<typeof answer>

/** What is said of each fault: a fixed text, so that it repeats nothing. */
const FAULTS = {
  busy: 'busy: the model server does not answer at its address, is not ready or works on another question. Ask again later.',
  too_long: 'too_long: the question does not fit the context of the model. Ask with less text.',
  failed: `failed: there is no answer. The arguments do not fit the schema of the tool, the question took over ${LIMIT_MS / 60_000} minutes, or the model server failed.`,
}
type Fault = keyof typeof FAULTS

/** The parts of an answer of `llama-server` that are used. */
const completion = z.object({ model: z.string(), choices: z.array(z.object({ finish_reason: z.string(), message: z.object({ content: z.string() }) })).min(1) })
const tooLong = z.object({ error: z.object({ type: z.literal('exceed_context_size_error') }) })

/** Asks the model server at `model`, until `signal` ends the request. */
async function complete(model: string, { system, prompt, max_tokens }: z.infer<typeof question>, signal: AbortSignal): Promise<Answer | Fault> {
  const body = JSON.stringify({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    max_tokens,
    stream: false,
  })
  // Not `fetch`, which follows a redirect, goes to the proxy that the environment can name, and waits five minutes at
  // most for an answer to begin. An agent of its own, which `false` makes, has no proxy either.
  const sent = request(new URL('/v1/chat/completions', model), {
    method: 'POST',
    agent: false,
    signal,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
  })
  let connected = false
  sent.once('socket', (socket) => socket.once('connect', () => (connected = true)))
  // An error after the answer began ends the reading of it too, which says so.
  sent.on('error', () => {})
  try {
    sent.end(body)
    const [response] = (await once(sent, 'response')) as [IncomingMessage]
    const status = response.statusCode
    if (status === 503 || status === 429) return 'busy'
    const parts: Buffer[] = []
    let size = 0
    for await (const part of response as AsyncIterable<Buffer>) {
      size += part.length
      if (size > MOST_BYTES) return 'failed'
      parts.push(part)
    }
    const said: unknown = JSON.parse(Buffer.concat(parts).toString())
    if (status === 400 && tooLong.safeParse(said).success) return 'too_long'
    if (status !== 200) return 'failed'
    const { model: name, choices } = completion.parse(said)
    return { text: choices[0]!.message.content, model: name, finish: choices[0]!.finish_reason }
  } catch {
    return connected || signal.aborted ? 'failed' : 'busy'
  } finally {
    sent.destroy()
  }
}

/** The HTTP server of the program, which answers the devices of `settings`. */
export function createGateway({ model, devices }: Settings): Server {
  /** Whether a question is with the model server: the next one is told so instead of waiting. */
  let working = false
  async function ask(args: unknown, gone: AbortSignal): Promise<Answer | Fault> {
    const { data } = question.safeParse(args)
    if (!data) return 'failed'
    if (working) return 'busy'
    working = true
    try {
      return await complete(model, data, AbortSignal.any([gone, AbortSignal.timeout(LIMIT_MS)]))
    } finally {
      working = false
    }
  }
  return createHttp(undefined, devices, ({ name }) => {
    const server = new McpServer({ name: 'model', version: '0.0.0' })
    server.registerTool(
      TOOL,
      {
        title: 'Ask the model',
        description: `Asks the language model on this server's machine one question and returns its answer. Neither is kept. It works on one question at a time. An error begins with busy (ask again later), too_long (ask with less text) or failed.`,
        inputSchema: advertised(question),
        outputSchema: answer,
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (args: unknown, { mcpReq: { signal } }) => {
        const [time, from] = [new Date().toISOString(), performance.now()]
        const result = await ask(args, signal)
        const size = (text: unknown) => (typeof text === 'string' ? [...text].length : 0)
        const { system, prompt } = isSettings(args) ? args : {}
        const [text, outcome] = typeof result === 'string' ? ['', signal.aborted ? 'gone' : result] : [result.text, 'answered']
        process.stdout.write(
          `${JSON.stringify({ time, name, tool: TOOL, system: size(system), prompt: size(prompt), answer: size(text), seconds: Math.round(performance.now() - from) / 1000, outcome })}\n`,
        )
        if (typeof result === 'string') return { isError: true as const, content: [{ type: 'text' as const, text: FAULTS[result] }] }
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result }
      },
    )
    return server
  })
}
