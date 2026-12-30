/**
 * The muse-website Profile row: one text Worker per listed muse.ai Account. A turn runs the muse-cli command
 * (github.com/nikships/muse-cli, MIT), which speaks the muse.ai gateway itself: it starts a side chat of its
 * own, sends the step's text there once, reads the reply, and deletes that side chat whatever the end.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, constants, lstat, mkdir, mkdtemp, open, opendir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { z } from 'zod'
import { setTimeout as delay } from 'node:timers/promises'
import { hostHome } from '@system/api/socket'
import { ATTEMPT_ENV, inNamespace, settleAttempt } from '@system/work/processes'
import { hasQuotation, isLong, isNoReport, oneLine } from '../../answer.ts'
import { NotAsked, WebsiteError, noAnswer, signedOut } from '../../errors.ts'
import { websiteRow, type Kept } from '../../row.ts'

export const name = 'muse-website'
export const inject = ['work', 'credentials']

/**
 * muse-cli sends a text as one Noise message, of at most 65,535 bytes. Read in muse-cli 0.3.35: `send` writes the
 * text into JSON with Python's `json.dumps`, then wraps that in an ApplicationRequest, a ServiceFrame, a
 * ServiceRequest and a NoiseTransportFrame, and splits nothing. Those four messages, built from its descriptor
 * files around a text, added 291 bytes with the IDs a turn has (node_id 16 characters, session_id 36) and 431
 * with a node_id of 64 and a session_id of 128. 1,024 bytes are left for them.
 */
const SEND_LIMIT = 65_535 - 1024
/** The bytes a text takes in that JSON: all but printable ASCII is escaped, `é` as `\u00e9`, a newline as `\n`. */
const sentBytes = (text: string) => text.replace(/[^ -~]|["\\]/g, (one) => ('"\\\b\t\n\f\r'.includes(one) ? '\\n' : '\\u0000')).length
const DELETE_RETRY_MS = 3_000
/** What all tries of the delete get together once the Attempt is cancelled: the result is due within 30 s of that. */
const CANCELLED_DELETE_MS = 15_000
/**
 * How long the side chat may stay quiet after a reply that is no report. Muse can be quiet for minutes while it browses;
 * after a refusal nothing more comes, and the wait holds the Account.
 */
const NO_REPORT_QUIET_MS = 5 * 60_000
/** The pause between two reads while a report is waited for and the side chat has been quiet for settleSeconds, when it fits before the deadline: a 429 at a read ends the Attempt and rests the Account. */
const QUIET_READ_MS = 30_000
/** How long before the time limit of the Attempt the wait for the answer ends: the last read, one start of muse-cli, must fit. */
const LAST_READ_MS = 15_000
/** How long `settle` waits for the removal of a private home; what takes longer goes on after its answer. */
const REMOVE_MS = 10_000
/** muse-cli makes this 429 itself when the gateway refuses the WebSocket's HTTP upgrade (0.3.35, gateway.py): a refused connection, not the Account's limit. */
const CONNECTION_REFUSED_429 = /gateway status=429\b.*refused the WebSocket connection \(HTTP 429\)/i
/**
 * muse-cli begins every fault of getting its token with "auth error", also a server's: with a status that follows as
 * `hatch/token -> 503`, only 401 and 403 refuse the login.
 */
const LOGIN_REFUSED = /^auth error(?!: \S+ -> (?!40[13]\b)\d)|gateway status=40[13]\b/im
/** A limit, at the gateway or at a request for the token. */
const LIMITED = /(?:gateway status=|^auth error: \S+ -> )429\b/im
/** How `status` says it, which asks another address than a turn. */
const SESSION_REFUSED = /\bapi\/session -> 401\b/
/** After login and 429 failures are classified, other 4xx, of the gateway or for the token, refuse the request except timeouts and conflicts. */
const REQUEST_REFUSED = /^usage:|(?:gateway status=|^auth error: \S+ -> )4(?!08|09)\d\d/im

/** Ends the processes of an Attempt, then removes the private homes that a killed Host left of it. */
async function settle(attempt: string): Promise<boolean> {
  if (!(await settleAttempt(attempt))) return false
  let timer: NodeJS.Timeout | undefined
  // A Host of an older release made them in the temporary directory.
  const removed = Promise.all([hostHome(), tmpdir()].map((directory) => removeHomes(attempt, directory)))
  await Promise.race([
    removed,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, REMOVE_MS)
    }),
  ])
  clearTimeout(timer)
  return true
}

const row = websiteRow({
  name,
  provider: 'Muse',
  credential: 'cookiesRef',
  reports: 'model',
  mode: z.literal('auto'),
  defaultMode: 'auto',
  defaultCapabilities: ['brainstorm.idea'],
  account: {
    // The muse-cli executable; a Host started by systemd may not have the operator's PATH.
    command: z.string().min(1).default('muse-cli'),
    // How long `send` waits for the reply; the row's timeout still bounds the whole Attempt.
    waitSeconds: z.number().int().min(10).max(3600).default(900),
    // How long the side chat must stay quiet, its last reply finished, before that reply is taken as the answer.
    settleSeconds: z.number().int().min(0).max(300).default(30),
  },
  turn: museTurn,
  settle,
})
export type MuseConfig = z.input<typeof row.schema>
export const museWorkers = row.workers
export const rowWorkers = row.rowWorkers
export const apply = row.apply

/**
 * Run by muse-cli's own interpreter with `-c`: it reads the text from stdin, puts it after the first argument and runs
 * the script named before them as `__main__`. `-c` puts the working directory first on the module path, where a script
 * that is run has its own directory.
 */
const LAUNCHER = `import os, sys
script, first, *rest = sys.argv[1:]
if sys.path[0] == '':
    sys.path[0] = os.path.dirname(os.path.realpath(script))
sys.argv = [script, first, sys.stdin.buffer.read().decode('utf-8'), *rest]
import runpy
runpy.run_path(script, run_name='__main__')
`

/** The file that a command names, a path or a name on `path`, when it can be run. */
async function executable(command: string, path: string): Promise<string | undefined> {
  for (const candidate of command.includes('/') ? [command] : path.split(delimiter).map((directory) => join(directory || '.', command))) {
    try {
      if (!(await stat(candidate)).isFile()) continue
      await access(candidate, constants.X_OK)
      return candidate
    } catch {}
  }
  return undefined
}

/**
 * The argv that starts `command` with a text read from stdin: every user of the machine can read a command line. It is
 * followed by the command's arguments, and the text goes after the first of them. It rejects a command whose first line
 * names no Python interpreter, found as the shell finds it on `path`.
 */
export async function textOnStdin(command: string, path: string): Promise<string[]> {
  const refused = (why: string) => new WebsiteError(`muse-cli cannot be given the text: ${why}; nothing was sent`, 'overloaded')
  const script = await executable(command, path)
  let head = ''
  try {
    const file = await open(script!)
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(512), 0, 512, 0)
      head = buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
  } catch {
    throw refused(`${command} could not be read as an executable file`)
  }
  // As Linux reads it: the interpreter, and all that follows it as one argument.
  const [, interpreter = '', argument] = /^#![ \t]*(\S+)(?:[ \t]+(.*?))?[ \t]*(?:\n|$)/.exec(head) ?? []
  const python = /^python(\d+(\.\d+)?)?$/
  const named =
    basename(interpreter) === 'env' ? python.test(argument ?? '') : python.test(basename(interpreter)) && /^(-[bBdEiIOPqsSuv]+)?$/.test(argument ?? '')
  if (!named) throw refused(`${command} is not a Python script, its first line names no Python interpreter`)
  return [interpreter, ...(argument ? [argument] : []), '-c', LAUNCHER, script!]
}

/** How the names of an Attempt's private homes begin; six characters of `mkdtemp` follow. A hash, because an Attempt's ID may hold any character, and one ID may begin with another. */
const homePrefix = (attempt: string) => `system-muse-${createHash('sha256').update(attempt).digest('hex').slice(0, 32)}-`
const loginFile = (home: string) => join(home, '.config', 'muse-cli', 'cookies.txt')

/** Removes a private home, the login first, so what keeps the rest keeps no login. It says on stderr what it could not remove, and never rejects. */
async function removeHome(home: string): Promise<void> {
  try {
    await rm(loginFile(home), { force: true })
    await rm(home, { recursive: true, force: true })
  } catch (error) {
    process.stderr.write(`muse-website: ${home} is left: ${oneLine(String(error))}\n`)
  }
}

/**
 * Removes the private homes a killed Host left of an Attempt in `directory`: directories of this user, no link. It never
 * rejects.
 */
async function removeHomes(attempt: string, directory: string): Promise<void> {
  const prefix = homePrefix(attempt)
  try {
    for await (const { name } of await opendir(directory, { bufferSize: 1024 })) {
      if (!name.startsWith(prefix)) continue
      const home = join(directory, name)
      const found = await lstat(home)
      if (found.isDirectory() && found.uid === process.getuid?.()) await removeHome(home)
    }
  } catch (error) {
    process.stderr.write(`muse-website: the private homes of Attempt ${oneLine(attempt)} could not be looked for in ${directory}: ${oneLine(String(error))}\n`)
  }
}

/**
 * What `act` gives with the environment of a private home that holds the login. The login lives only there, inside the
 * Host home, readable by the Host's user alone, and goes with it.
 */
async function inPrivateHome<T>(attempt: string, credential: string, act: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const home = await mkdtemp(join(hostHome(), homePrefix(attempt)))
  try {
    await mkdir(join(home, '.config', 'muse-cli'), { recursive: true, mode: 0o700 })
    await writeFile(loginFile(home), `${credential}\n`, { mode: 0o600 })
    const env: Record<string, string> = {
      HOME: home,
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      LANG: process.env.LANG ?? 'C.UTF-8',
      MUSE_NO_UPDATE_CHECK: '1',
      [ATTEMPT_ENV]: attempt,
    }
    for (const [key, value] of Object.entries(process.env)) if (key.startsWith('MUSE_') && value !== undefined) env[key] = value
    return await act(env)
  } finally {
    await removeHome(home)
  }
}

/** Runs a command to its end, with `text` on its stdin. An abort signals only the process started here, so the end of that one ends the command. */
const start = (command: string[], env: Record<string, string>, signal: AbortSignal, text?: string) =>
  new Promise<Ran>((resolve) => {
    const [file, ...argv] = inNamespace(command, '--die-with-parent')
    const child = execFile(file!, argv, { env, signal, maxBuffer: 32 * 1024 * 1024, killSignal: 'SIGTERM' }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : null) : 0
      resolve({ code, stdout: String(stdout), stderr: String(stderr) })
    })
    // A command that ends before it read the text says why by its exit status.
    child.stdin!.on('error', () => {})
    child.stdin!.end(text)
  })

/** The mark of the checks of a login that is not stored: one for each Host home, so that what a killed page left there is found. */
const checkMark = () => `login-check ${hostHome()}`
/** Ends what the checks of this Host home have running or left behind, a private home with a login among it. */
export const endLoginChecks = async (): Promise<void> => void (await settle(checkMark()))

/**
 * Whose login this is, as a short hash of the ID that `muse-cli status` prints for each person. It throws as a turn does, and
 * never with what the command printed, which can quote the login. `endLoginChecks` follows it.
 */
export function museLogin(account: unknown, credential: string, signal: AbortSignal): Promise<string> {
  const { command } = row.schema.parse({ accounts: [account] }).accounts[0] as unknown as { command: string }
  return inPrivateHome(checkMark(), credential, async (env) => {
    if (!(await executable(command, env.PATH!))) throw new NotAsked('muse-cli is no file that can be run')
    const { code, stdout, stderr } = await start([command, 'status'], env, signal)
    let person: unknown
    try {
      person = code === 0 && JSON.parse(stdout).vm_id
    } catch {}
    if (person && ['string', 'number'].includes(typeof person)) return createHash('sha256').update(String(person)).digest('hex').slice(0, 8)
    throw LOGIN_REFUSED.test(stderr) || SESSION_REFUSED.test(stdout + stderr) ? signedOut() : noAnswer('muse-cli status named nobody')
  })
}

/** A command that ended well and whose output cannot be read. */
class NoJson extends WebsiteError {}

interface Ran {
  code: number | null
  stdout: string
  stderr: string
}

/** The words for a reply that ended without being completed. Not read from muse.ai: another word counts as still being written, so an unknown one costs the wait and never gives half a text. */
const FAILED = /^(failed|failure|error|errored|cancelled|canceled|aborted|interrupted|stopped|incomplete|rejected|expired|timed_out|timeout)$/i
/** An assistant message of the side chat, as `history --raw` prints it; a message still being written has no status, or one that is neither `completed` nor FAILED. */
interface Event {
  seq?: number
  event_name?: string
  message_id?: string
  reply_to_message_id?: string
  payload?: { status?: string; display_text?: string; content?: string; message_id?: string; reply_to_message_id?: string }
}
const isCompleted = (event: Event) => event.payload?.status === 'completed'
const replyText = (event: Event) => event.payload?.display_text || event.payload?.content || ''
/** A message that names itself as the one it answers is a push of the agent's own, not a reply (as muse-cli tells them apart). */
const pushed = (event: Event) => {
  const target = event.reply_to_message_id || event.payload?.reply_to_message_id
  return Boolean(target) && target === (event.payload?.message_id || event.message_id)
}

async function museTurn(
  o: {
    attempt: string
    credential: string
    account: { command: string; waitSeconds: number; settleSeconds: number }
    text: string
    asksReport: boolean
    signal: AbortSignal
    cancel: AbortSignal
    endsAt: number
  },
  kept: Kept,
): Promise<void> {
  const size = sentBytes(o.text)
  if (size > SEND_LIMIT)
    throw new WebsiteError(
      `the text is too long for Muse: ${size} bytes as muse-cli sends it (${Buffer.byteLength(o.text)} bytes of UTF-8), at most ${SEND_LIMIT}; nothing was sent`,
      'too-long',
    )
  await inPrivateHome(o.attempt, o.credential, async (env) => {
    // Found before anything is started, so a command that cannot be given the text makes no side chat.
    const sending = await textOnStdin(o.account.command, env.PATH!)
    const run = (args: string[], signal: AbortSignal, text?: string) =>
      start([...(text === undefined ? [o.account.command] : sending), ...args], env, signal, text)
    const fail = (step: string, ran: Ran): never => {
      kept.raw += `${step}: exit ${ran.code}\n${ran.stderr}\n`
      if (LOGIN_REFUSED.test(ran.stderr)) throw new WebsiteError('muse.ai refused the login; a person must sign in again', 'signed-out')
      const unavailable = CONNECTION_REFUSED_429.test(ran.stderr)
        ? 'overloaded'
        : LIMITED.test(ran.stderr)
          ? 'quota'
          : REQUEST_REFUSED.test(ran.stderr)
            ? undefined
            : 'overloaded'
      // The answer that `auth error` quotes may span lines: the first of them names the status.
      const lines = ran.stderr.trim().split('\n')
      const said = lines.find((line) => line.startsWith('auth error')) ?? lines.at(-1)
      throw new WebsiteError(`muse-cli ${step} failed: ${said || `exit ${ran.code}`}`, unavailable)
    }
    const json = (step: string, ran: Ran): any => {
      if (ran.code !== 0) fail(step, ran)
      try {
        return JSON.parse(ran.stdout)
      } catch {
        throw new NoJson(`muse-cli ${step} printed no JSON`)
      }
    }

    const started = json('session-start', await run(['session-start', '--title', 'System'], o.signal))
    const session = String(started?.session_id ?? started?.id ?? '')
    if (!session) throw new WebsiteError('muse-cli session-start named no side chat')
    kept.conversation = session
    try {
      // Sent once: a reply that does not come in time, or a fault after the send, is reported, never repeated.
      const sentAt = performance.now()
      const deadline = Math.min(sentAt + o.account.waitSeconds * 1000, o.endsAt - LAST_READ_MS)
      const ran = await run(['send', '--thread', session, '--wait', String(o.account.waitSeconds)], o.signal, o.text)
      if (o.signal.aborted) throw new WebsiteError('cancelled; muse-cli was stopped')
      const sent = json('send', ran)
      const first = sent?.reply?.text
      if (typeof first !== 'string' || !first.trim())
        throw new WebsiteError(`no reply came within ${o.account.waitSeconds} s; the message was not sent again`, 'overloaded')
      // `send` returns the first finished reply, and Muse, an agent, may first only announce its work
      // ("Synthesizing the three reports…") and answer in a later message. The answer is the last reply
      // once the side chat has stayed quiet for settleSeconds with every reply finished. Where a report is
      // asked for, it is the last reply with a quotation line, else the last that is a report, so a closing message after it does not replace it;
      // while there is none, the side chat is read on until it was quiet for NO_REPORT_QUIET_MS or the deadline.
      // Where no report is asked for, a last reply with the form of none does not replace the last long one before it.
      const from = Number(sent.reply.seq ?? 0)
      let answer: Event | undefined = { seq: from, message_id: String(sent.reply.message_id ?? ''), payload: { status: 'completed', display_text: first } }
      let newest = -1
      let statuses = ''
      let quietSince = performance.now()
      let writing = false
      let noReport = false
      let settled = false
      let failedReads = 0
      const waited = () => Math.round((performance.now() - sentAt) / 1000)
      const unanswered = () =>
        new WebsiteError(
          `after ${waited()} s Muse had given no ${answer ? `report, only: "${oneLine(replyText(answer))}"` : 'finished reply'}; the message was not sent again`,
          'overloaded',
        )
      for (;;) {
        const logged = kept.raw
        let events: Event[] = []
        let failure: unknown
        try {
          events = json('history', await run(['history', '--thread', session, '--limit', '20', '--raw'], o.signal))?.chat_events ?? []
        } catch (error) {
          // The reply is there: a read the service did not answer, or that cannot be read, is made again, never the send.
          if (o.signal.aborted || !(error instanceof NoJson || (error instanceof WebsiteError && error.unavailable === 'overloaded'))) throw error
          failure = error
          failedReads++
        }
        if (o.signal.aborted) throw new WebsiteError('cancelled; muse-cli was stopped')
        if (!failure) {
          const replies = events
            .filter((event) => event.event_name === 'message.assistant' && (event.seq ?? 0) >= from && !pushed(event) && replyText(event))
            .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
          writing = replies.some((event) => !isCompleted(event) && !FAILED.test(event.payload?.status ?? ''))
          // The answer so far stays a candidate: `history` gives the last 20 events, and a report may no longer be among them.
          // Unless `history` says now that it is not completed.
          const held: Event | undefined = answer
          const finished: Event[] = [
            ...(held && !replies.some((event) => event.seq === held.seq && !isCompleted(event)) ? [held] : []),
            ...replies.filter(isCompleted),
          ]
          const last = finished.at(-1)
          const report = o.asksReport
            ? (finished.findLast((event) => hasQuotation(replyText(event))) ?? finished.findLast((event) => !isNoReport(replyText(event))))
            : undefined
          // While a report is waited for there is no long reply either: a long one has the form of a report.
          const long = last && isNoReport(replyText(last)) ? finished.findLast((event) => isLong(replyText(event))) : undefined
          answer = report ?? long ?? last
          noReport = o.asksReport && !report
          // A new event of any kind restarts the quiet; while a report is waited for, so does a change of a reply's status, such as its end.
          const latest = Math.max(-1, ...events.map((event) => event.seq ?? 0))
          const nowStatuses = replies.map((event) => event.payload?.status).join()
          if (latest !== newest || (noReport && nowStatuses !== statuses)) quietSince = performance.now()
          newest = latest
          statuses = nowStatuses
          const quiet = performance.now() - quietSince
          settled = quiet >= o.account.settleSeconds * 1000
          if (!writing && settled && !noReport) break
          if (!writing && settled && quiet >= NO_REPORT_QUIET_MS) throw unanswered()
        }
        const pause =
          noReport && settled && performance.now() + QUIET_READ_MS <= deadline ? QUIET_READ_MS : Math.max(1, Math.min(5, o.account.settleSeconds)) * 1000
        if (performance.now() + pause > deadline) {
          if (failure) throw failure
          if (writing) throw new WebsiteError(`the reply was still being written after ${waited()} s; the message was not sent again`, 'overloaded')
          if (noReport) throw unanswered()
          break
        }
        // The log keeps the last failure alone, whatever their number.
        kept.raw = logged
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            o.signal.removeEventListener('abort', done)
            resolve()
          }
          const timer = setTimeout(done, pause)
          o.signal.addEventListener('abort', done)
        })
        if (o.signal.aborted) throw new WebsiteError('cancelled; muse-cli was stopped')
      }
      if (failedReads) kept.raw += `reads of the side chat that failed: ${failedReads}\n`
      if (!answer) throw unanswered()
      kept.text = replyText(answer)
      kept.raw += `reply message: ${String(answer.payload?.message_id ?? answer.message_id ?? '')}\n`
    } finally {
      // Delete the side chat this turn made, and only that one, whatever the end.
      // muse.ai refuses to delete a chat while its reply is still being finished (409 conflict): try again for a minute.
      const until = performance.now() + 60_000
      // A cancel, before or during the delete, leaves it CANCELLED_DELETE_MS.
      const givenUp = new AbortController()
      let limit: NodeJS.Timeout | undefined
      const cancelled = () => {
        limit = setTimeout(() => givenUp.abort(), CANCELLED_DELETE_MS)
      }
      if (o.cancel.aborted) cancelled()
      else o.cancel.addEventListener('abort', cancelled, { once: true })
      const remove = () => run(['session-delete', session], AbortSignal.any([givenUp.signal, AbortSignal.timeout(60_000)]))
      let removed = await remove()
      while (removed.code !== 0 && /conflict|active message/.test(removed.stderr) && performance.now() < until) {
        await delay(DELETE_RETRY_MS, undefined, { signal: givenUp.signal }).catch(() => {})
        if (givenUp.signal.aborted) break
        removed = await remove()
      }
      clearTimeout(limit)
      o.cancel.removeEventListener('abort', cancelled)
      kept.raw += `side chat deleted: ${removed.code === 0 ? 'yes' : `no (exit ${removed.code}) ${removed.stderr.trim().split('\n').at(-1) ?? ''}`}\n`
    }
  })
}
