/**
 * The muse-website Profile row: one text Worker per listed muse.ai Account. A turn runs the muse-cli command
 * (github.com/nikships/muse-cli, MIT), which speaks the muse.ai gateway itself: it starts a side chat of its
 * own, sends the step's text there once, reads the reply, and deletes that side chat whatever the end.
 */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { WebsiteError } from '../../errors.ts'
import { websiteRow, type Kept } from '../../row.ts'

export const name = 'muse-website'
export const inject = ['work', 'credentials']

/** Linux refuses a single argument longer than this, and the text is one argument of `send`. */
const ARGUMENT_LIMIT = 128 * 1024 - 1
const DELETE_RETRY_MS = 3_000

const row = websiteRow({
  name, provider: 'Muse', credential: 'cookiesRef', reports: 'model',
  mode: z.literal('auto'), defaultMode: 'auto', defaultCapabilities: ['brainstorm.idea'],
  account: {
    // The muse-cli executable; a Host started by systemd may not have the operator's PATH.
    command: z.string().min(1).default('muse-cli'),
    // How long `send` waits for the reply; the row's timeout still bounds the whole Attempt.
    waitSeconds: z.number().int().min(10).max(3600).default(900),
  },
  turn: museTurn,
})
export type MuseConfig = z.input<typeof row.schema>
export const museWorkers = row.workers
export const apply = row.apply

interface Ran { code: number | null; stdout: string; stderr: string }

async function museTurn(o: { credential: string; account: { command: string; waitSeconds: number }; text: string; signal: AbortSignal }, kept: Kept): Promise<void> {
  if (Buffer.byteLength(o.text) > ARGUMENT_LIMIT) throw new WebsiteError('the prompt is longer than one command-line argument can carry; nothing was sent')
  // The login lives only in a home of this turn, readable by the Host's user alone, and goes with it.
  const home = await mkdtemp(join(tmpdir(), 'system-muse-'))
  try {
    await mkdir(join(home, '.config', 'muse-cli'), { recursive: true, mode: 0o700 })
    await writeFile(join(home, '.config', 'muse-cli', 'cookies.txt'), `${o.credential}\n`, { mode: 0o600 })
    const env: Record<string, string> = { HOME: home, PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: process.env.LANG ?? 'C.UTF-8', MUSE_NO_UPDATE_CHECK: '1' }
    for (const [key, value] of Object.entries(process.env)) if (key.startsWith('MUSE_') && value !== undefined) env[key] = value
    const run = (args: string[], signal: AbortSignal) => new Promise<Ran>(resolve => {
      execFile(o.account.command, args, { env, signal, maxBuffer: 32 * 1024 * 1024, killSignal: 'SIGTERM' }, (error, stdout, stderr) => {
        const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : null) : 0
        resolve({ code, stdout: String(stdout), stderr: String(stderr) })
      })
    })
    const fail = (step: string, ran: Ran): never => {
      kept.raw += `${step}: exit ${ran.code}\n${ran.stderr}\n`
      if (/^auth error/m.test(ran.stderr)) throw new WebsiteError('muse.ai refused the login; a person must sign in again', 'signed-out')
      throw new WebsiteError(`muse-cli ${step} failed: ${ran.stderr.trim().split('\n').at(-1) || `exit ${ran.code}`}`)
    }
    const json = (step: string, ran: Ran): any => {
      if (ran.code !== 0) fail(step, ran)
      try { return JSON.parse(ran.stdout) } catch { throw new WebsiteError(`muse-cli ${step} printed no JSON`) }
    }

    const started = json('session-start', await run(['session-start', '--title', 'System'], o.signal))
    const session = String(started?.session_id ?? started?.id ?? '')
    if (!session) throw new WebsiteError('muse-cli session-start named no side chat')
    kept.conversation = session
    try {
      // Sent once: a reply that does not come in time, or a fault after the send, is reported, never repeated.
      const ran = await run(['send', o.text, '--thread', session, '--wait', String(o.account.waitSeconds)], o.signal)
      if (o.signal.aborted) throw new WebsiteError('cancelled; muse-cli was stopped')
      const sent = json('send', ran)
      const text = sent?.reply?.text
      if (typeof text !== 'string' || !text.trim()) throw new WebsiteError(`no reply came within ${o.account.waitSeconds} s; the message was not sent again`)
      kept.text = text
      kept.raw += `reply message: ${String(sent.reply.message_id ?? '')}\n`
    } finally {
      // Delete the side chat this turn made, and only that one, whatever the end.
      // muse.ai refuses to delete a chat while its reply is still being finished (409 conflict): try again for a minute.
      const until = Date.now() + 60_000
      let removed = await run(['session-delete', session], AbortSignal.timeout(60_000))
      while (removed.code !== 0 && /conflict|active message/.test(removed.stderr) && Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, DELETE_RETRY_MS))
        removed = await run(['session-delete', session], AbortSignal.timeout(60_000))
      }
      kept.raw += `side chat deleted: ${removed.code === 0 ? 'yes' : `no (exit ${removed.code}) ${removed.stderr.trim().split('\n').at(-1) ?? ''}`}\n`
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
