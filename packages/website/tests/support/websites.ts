/** The websites of the five rows that use `fetch`, the server of `local-model` among them: each says only what its protocol needs for one turn. */
import type { ServerResponse } from 'node:http'
import type { Worker } from '@system/work'
import { chatgptWorkers } from '../../src/providers/chatgpt/index.ts'
import { deepseekWorkers } from '../../src/providers/deepseek/index.ts'
import { sha3 } from '../../src/providers/deepseek/protocol.ts'
import { geminiWorkers } from '../../src/providers/gemini/index.ts'
import { kimiWorkers } from '../../src/providers/kimi/index.ts'
import { envelope } from '../../src/providers/kimi/protocol.ts'
import { localModelWorkers } from '../../src/providers/local-model/index.ts'
import type { Dependencies } from '../../src/row.ts'

export const json = (res: ServerResponse, body: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
const events = (res: ServerResponse, frames: unknown[]) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const frame of frames) res.write(`data: ${JSON.stringify(frame)}\n\n`)
}

/** One website: the answers that come before the turn, the request that is the turn, and how the turn goes. */
export interface Website {
  workers(input: unknown, deps: Dependencies): Worker[]
  account: Record<string, unknown>
  credential: string
  before(path: string, res: ServerResponse): unknown
  turn: string
  succeeds(res: ServerResponse, text?: string): unknown
  /** Starts an answer and never ends it. */
  hangs(res: ServerResponse): unknown
  /** A refusal for want of quota; absent, HTTP 429. */
  quota?(res: ServerResponse): unknown
  /** What HTTP 429 ends as at a server that has no quota. */
  withoutQuota?: 'overloaded'
}

const gemini = (phase: string, text: string) => ({ data: { generate: { phase, turn: { currentTurnIdentifiers: { conversationId: 'c_standin' }, response: {
  selectedResponseId: 'chosen', modelResponses: [{ responseId: 'chosen', markdownResponse: text }],
} } } } })
const chatgpt = (text = 'A proposal.') => ({ message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: [text] }, metadata: { model_slug: 'gpt-6' } }, conversation_id: 'c_standin' })
const deepseek = (status: string, content = 'A proposal.') => [
  { v: { response: { message_id: 2, status: 'WIP', fragments: [{ id: 2, type: 'RESPONSE', content }] } } },
  ...(status ? [{ p: 'response/status', o: 'SET', v: status }] : []),
]
const solved = { algorithm: 'DeepSeekHashV1', salt: 'salt', expire_at: 1, difficulty: 50, signature: 's', target_path: '/api/v0/chat/completion', challenge: Buffer.from(sha3(Buffer.from('salt_1_37'), 1)).toString('hex') }
/** One time for every refusal, so that two can be compared. */
const reset = new Date(Date.now() + 32 * 60 * 60_000).toUTCString().split(' ')
const ok = (data: unknown) => ({ code: 0, data: { biz_code: 0, biz_data: data } })
const kimi = (res: ServerResponse, frames: unknown[]) => {
  res.writeHead(200, { 'Content-Type': 'application/connect+json' })
  for (const frame of frames) res.write(envelope(frame))
}
const local = (content = 'A proposal.', finish_reason: string | null = null) => ({ model: 'served', choices: [{ index: 0, delta: { content }, finish_reason }] })
const kimiAnswer = (content = 'A proposal.') => [{ op: 'set', chat: { id: 'chat-1' } }, { op: 'set', mask: 'block.text', block: { id: '10', text: { content } } }]

export const websites: Record<string, Website> = {
  'gemini-website': {
    workers: geminiWorkers,
    account: { ref: 'gemini-website/1', cookiesRef: 'COOKIES' },
    credential: '__Secure-1PSID=contract-login-value-0123456789; SAPISID=contract-signing-value-0123456789',
    before: (path, res) => path === '/agent'
      ? res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<script>window.WIZ_global_data = ${JSON.stringify({ cfb2h: 'build', eptZe: '/_/BardChatUi', TuX5cc: 'en-US' })}; var q={"graphqlSubscriptionChatTransportSubscription":"2//contractSignature01234567890+M="};</script>`)
      : res.writeHead(200, { 'Content-Type': 'text/plain' }).end('token-1'),
    turn: '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription',
    succeeds: (res, text = 'A proposal.') => res.writeHead(200, { 'Content-Type': 'application/json' }).end(`)]}'\n[${JSON.stringify(gemini('COMPLETED', text))}]`),
    hangs: res => res.writeHead(200, { 'Content-Type': 'application/json' }).write(`)]}'\n[${JSON.stringify(gemini('RUNNING', 'A'))},`),
  },
  'chatgpt-website': {
    workers: chatgptWorkers,
    account: { ref: 'chatgpt-website/1', cookiesRef: 'COOKIES', userAgent: 'contract-agent' },
    credential: 'oai-did=device-0123456789abcdef; __Secure-next-auth.session-token=contract-session-value-0123456789',
    before: (path, res) => json(res, path === '/api/auth/session' ? { accessToken: 'contract-access-token-0123456789' } : { token: 'requirements', proofofwork: { required: false } }),
    turn: '/backend-api/f/conversation',
    succeeds: (res, text) => { events(res, [chatgpt(text)]); res.end('data: [DONE]\n\n') },
    hangs: res => events(res, [chatgpt()]),
  },
  'deepseek-website': {
    workers: deepseekWorkers,
    account: { ref: 'deepseek-website/1', tokenRef: 'TOKEN' },
    credential: 'contract-deepseek-token-0123456789',
    before: (path, res) => json(res, ok(path.endsWith('/create') ? { chat_session: { id: 'session-1' } } : path.endsWith('/create_pow_challenge') ? { challenge: solved } : null)),
    turn: '/api/v0/chat/completion',
    succeeds: (res, text) => { events(res, deepseek('FINISHED', text)); res.end() },
    hangs: res => events(res, deepseek('')),
    // The website names when a limit resets, which is the Quota reading.
    quota: res => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end(`event: hint\ndata: ${JSON.stringify({ type: 'error', content: `Usage limit reached. Your limit will reset on ${reset[2]} ${Number(reset[1])}, ${reset[3]} at ${reset[4]!.slice(0, 5)}.`, finish_reason: 'rate_limit_reached' })}\n\n`)
    },
  },
  'kimi-website': {
    workers: kimiWorkers,
    account: { ref: 'kimi-website/1', tokenRef: 'TOKEN' },
    credential: `eyJhbGciOiJIUzUxMiJ9.${Buffer.from(JSON.stringify({ aud: ['kimi.ai'] })).toString('base64url')}.contract-signature-0123456789`,
    before: (path, res) => json(res, path.endsWith('/RefreshToken') ? { accessToken: 'contract-kimi-access-token-0123456789' } : {}),
    turn: '/apiv2/kimi.gateway.chat.v1.ChatService/Chat',
    succeeds: (res, text) => {
      kimi(res, [...kimiAnswer(text), { op: 'set', mask: 'message.status', message: { status: 'MESSAGE_STATUS_COMPLETED' } }])
      res.end()
    },
    hangs: res => kimi(res, kimiAnswer()),
  },
  'local-model': {
    workers: localModelWorkers,
    // A path of its own: it reaches the program of another machine only in the Account's endpoint.
    account: { ref: 'local-model/1', tokenRef: 'TOKEN', endpoint: 'http://127.0.0.1:8080/own/v1', models: { standard: 'served' } },
    credential: 'contract-local-key-0123456789',
    before: (_, res) => res.writeHead(404).end(),
    turn: '/own/v1/chat/completions',
    withoutQuota: 'overloaded',
    succeeds: (res, text) => { events(res, [local(text, 'stop')]); res.end('data: [DONE]\n\n') },
    hangs: res => events(res, [local()]),
  },
}
