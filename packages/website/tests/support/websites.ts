/** The websites of the two rows that use `fetch`: each says only what its protocol needs for one turn. */
import type { ServerResponse } from 'node:http'
import type { Worker } from '@system/work'
import { chatgptWorkers } from '../../src/providers/chatgpt/index.ts'
import { geminiWorkers } from '../../src/providers/gemini/index.ts'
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
}

const gemini = (phase: string, text: string) => ({
  data: {
    generate: {
      phase,
      turn: {
        currentTurnIdentifiers: { conversationId: 'c_standin' },
        response: {
          selectedResponseId: 'chosen',
          modelResponses: [{ responseId: 'chosen', markdownResponse: text }],
        },
      },
    },
  },
})
const chatgpt = (text = 'A proposal.') => ({
  message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: [text] }, metadata: { model_slug: 'gpt-6' } },
  conversation_id: 'c_standin',
})

export const websites: Record<string, Website> = {
  'gemini-website': {
    workers: geminiWorkers,
    account: { ref: 'gemini-website/1', cookiesRef: 'COOKIES' },
    credential: '__Secure-1PSID=contract-login-value-0123456789; SAPISID=contract-signing-value-0123456789',
    before: (path, res) =>
      path === '/agent'
        ? res
            .writeHead(200, { 'Content-Type': 'text/html' })
            .end(
              `<script>window.WIZ_global_data = ${JSON.stringify({ cfb2h: 'build', eptZe: '/_/BardChatUi', TuX5cc: 'en-US' })}; var q={"graphqlSubscriptionChatTransportSubscription":"2//contractSignature01234567890+M="};</script>`,
            )
        : res.writeHead(200, { 'Content-Type': 'text/plain' }).end('token-1'),
    turn: '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription',
    succeeds: (res, text = 'A proposal.') =>
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(`)]}'\n[${JSON.stringify(gemini('COMPLETED', text))}]`),
    hangs: (res) => res.writeHead(200, { 'Content-Type': 'application/json' }).write(`)]}'\n[${JSON.stringify(gemini('RUNNING', 'A'))},`),
  },
  'chatgpt-website': {
    workers: chatgptWorkers,
    account: { ref: 'chatgpt-website/1', cookiesRef: 'COOKIES', userAgent: 'contract-agent' },
    credential: 'oai-did=device-0123456789abcdef; __Secure-next-auth.session-token=contract-session-value-0123456789',
    before: (path, res) =>
      json(
        res,
        path === '/api/auth/session' ? { accessToken: 'contract-access-token-0123456789' } : { token: 'requirements', proofofwork: { required: false } },
      ),
    turn: '/backend-api/f/conversation',
    succeeds: (res, text) => {
      events(res, [chatgpt(text)])
      res.end('data: [DONE]\n\n')
    },
    hangs: (res) => events(res, [chatgpt()]),
  },
}
