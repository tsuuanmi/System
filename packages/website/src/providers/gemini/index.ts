/** The gemini-website Profile row: one text Worker per explicitly listed website Account. */
import { isNoReport, oneLine } from '../../answer.ts'
import { WebsiteError } from '../../errors.ts'
import { emptyAnswer } from './protocol.ts'
import { chatHttp, signedInEmail } from './http.ts'
import { websiteRow } from '../../row.ts'
import { z } from 'zod'

export const name = 'gemini-website'
export const inject = ['work', 'credentials']

/** The address of a card with a button, which only a person on the page can press. */
const ACTION_CARD = /https?:\/\/googleusercontent\.com\/action_card_content\/\d+/g

const row = websiteRow({
  name, provider: 'Gemini', credential: 'cookiesRef', reports: 'mode',
  mode: z.literal('auto'), defaultMode: 'auto',
  defaultCapabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
  email: o => signedInEmail({ http: o.http, cookie: o.credential, signal: o.signal }),
  async turn(o, kept) {
    const transcript = { answer: emptyAnswer(), raw: '' }
    try {
      await chatHttp({ http: o.http, cookie: o.credential, text: o.text, mode: 'auto', signal: o.signal }, transcript)
    } finally {
      Object.assign(kept, { model: transcript.answer.model, conversation: transcript.answer.conversationId, text: transcript.answer.text, raw: transcript.raw })
    }
    const besides = kept.text.replace(ACTION_CARD, '')
    if (besides !== kept.text && isNoReport(besides)) throw new WebsiteError(`Gemini answered only with a card with a button and a short text: "${oneLine(kept.text)}"; the request was not repeated`, 'overloaded')
  },
})
export type GeminiConfig = z.input<typeof row.schema>
export const geminiWorkers = row.workers
export const rowWorkers = row.rowWorkers
export const apply = row.apply
