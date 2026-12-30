/** The chatgpt-website Profile row: one text Worker per explicitly listed website Account. */
import { chatgptSession, chatgptTurn } from './http.ts'
import { websiteRow } from '../../row.ts'
import { z } from 'zod'

export const name = 'chatgpt-website'
export const inject = ['work', 'credentials']

// `auto`, or a Chat model's slug with the website's thinking effort after a colon (High is `gpt-6-thinking:extended`).
// A Work-mode model (`-wm`) spends the Account's Codex quota, so it is refused.
const EFFORTS = ['min', 'standard', 'extended', 'xhigh', 'max', 'ultra']
// The website's picker never pairs an effort with `auto`, so `auto:<effort>` is refused too.
const mode = z
  .string()
  .regex(
    new RegExp(`^(auto|(?!auto(:|$))[a-z0-9][a-z0-9.-]*(?<!-wm)(:(${EFFORTS.join('|')}))?)$`),
    `a mode is auto, or a Chat model slug, not a Work one (-wm), with an optional :effort (${EFFORTS.join(', ')})`,
  )

const row = websiteRow({
  name,
  provider: 'ChatGPT',
  credential: 'cookiesRef',
  reports: 'model',
  mode,
  defaultMode: 'auto',
  defaultCapabilities: ['brainstorm.idea'],
  account: { userAgent: z.string().min(1, 'an Account needs the browser User-Agent its cf_clearance is bound to') },
  email: async (o) => (await chatgptSession({ http: o.http, cookie: o.credential, userAgent: o.account.userAgent, signal: o.signal })).email,
  async turn(o, kept) {
    const [model, effort] = o.mode.split(':')
    await chatgptTurn(
      {
        http: o.http,
        cookie: o.credential,
        userAgent: o.account.userAgent,
        text: o.text,
        model: model!,
        ...(effort ? { effort } : {}),
        asksReport: o.asksReport,
        signal: o.signal,
      },
      kept,
    )
  },
})
export type ChatgptConfig = z.input<typeof row.schema>
export const chatgptWorkers = row.workers
export const rowWorkers = row.rowWorkers
export const spec = row.spec
export const askLogin = row.askLogin
export const apply = row.apply
