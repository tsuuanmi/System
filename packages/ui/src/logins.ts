/**
 * The dashboard's sign-in of a website Account with a pasted cookie: the website is asked whether the login works and whose
 * it is, and only a good one is stored under the Account's `cookiesRef` in `.credentials.yaml` of the Host home. What is known of
 * each sign-in is kept in `ui/logins.json`: when it was stored, a short hash of whose it is, and the rest that the Host had
 * the Account in then. No reason says a word of the paste or of a stored login, and nothing here writes to a log.
 */
import { randomBytes } from 'node:crypto'
import { closeSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { cookieOf, endLoginChecks, NoLogin, SITES, whose, type Row, type Whose } from '@system/website/login'
import { sameEmail } from '@system/work/accounts'
import { isMap } from 'yaml'
import { parsed, read, Refused, refused } from '@system/research/files'
import { restOf, type View } from './view.ts'

/** How long one check may take, with the questions to the other Accounts. The page waits a little longer. */
const CHECK_MS = 60_000
/** What the questions to the other Accounts leave of it: the Host is asked for 5 s at most, then the files are written. */
const REST_MS = 6_000
const FILES = { settings: 'the settings file', logins: 'the file of the stored logins', saved: 'ui/logins.json' }

/** An Account of a row, as the settings have it. */
interface Account {
  ref: string
  cookiesRef: string
  email?: string
}
interface Saved {
  /** When a login was stored here; none for another Account that a check only asked. */
  at?: string
  /** The rest of the Account in the Host as the login was stored, there while the Host has said nothing of the new login. */
  rest?: string
  /** Whose the login is, for a website that tells no email. */
  person?: string
}
/** The Accounts as `worker.list` gives them now. */
export type AskHost = () => Promise<{ ref: string; state: string; until?: string }[]>

/** Put `text` in place of the file in one step, at mode 0600, unless `check`, right before that step, throws. */
function replace(path: string, text: string, check = () => {}): void {
  const next = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const file = openSync(next, 'wx', 0o600)
    try {
      // The umask may have taken from the mode of `open`.
      fchmodSync(file, 0o600)
      writeFileSync(file, text)
      fsyncSync(file)
    } finally {
      closeSync(file)
    }
    check()
    renameSync(next, path)
  } finally {
    rmSync(next, { force: true })
  }
}

export function createLogins(home: string, { http, now = Date.now, step = () => {} }: { http?: typeof fetch; now?: () => number; step?: () => void } = {}) {
  const settingsFile = join(home, 'cordis.patch.yml')
  const loginsFile = join(home, '.credentials.yaml')
  const savedFile = join(home, 'ui', 'logins.json')
  let checking: { done: Promise<unknown>; stop: AbortController } | undefined

  /** The Accounts of a row: of its last config, of the Profile and then of the settings, as the Host takes it. */
  function accountsOf(row: Row): Account[] {
    let config: unknown
    const visit = (one: any) => {
      if (one?.id === row && 'config' in one) config = one.config
      for (const inner of [one?.insert, one?.config]) if (Array.isArray(inner)) inner.forEach(visit)
    }
    for (const file of [join(home, 'current', 'packages', 'host', 'cordis.yml'), settingsFile]) {
      const found = read(file, FILES.settings)
      const rows = found && parsed(found.bytes.toString(), FILES.settings).value
      if (Array.isArray(rows)) rows.forEach(visit)
    }
    const accounts = (config as { accounts?: unknown } | undefined)?.accounts
    return Array.isArray(accounts) ? accounts.filter((one) => typeof one?.ref === 'string' && typeof one.cookiesRef === 'string') : []
  }

  /** The stored logins as they are now, and the write of one of them. */
  function stored() {
    const before = read(loginsFile, FILES.logins)
    const { document, value } = parsed(before?.bytes.toString() ?? 'version: 1\nrefs: {}\n', FILES.logins)
    const all = value as { version?: unknown; refs?: Record<string, unknown> | null } | null
    if (!isMap(document.contents) || all?.version !== 1 || (all.refs && !isMap(document.get('refs'))))
      throw refused(`${FILES.logins} is not as the Host has it`)
    return {
      of: (name: string) => (typeof all.refs?.[name] === 'string' ? (all.refs[name] as string).trim() : undefined),
      put(name: string, login: string) {
        const refs = document.get('refs')
        if (!isMap(refs)) document.set('refs', document.createNode({}))
        else if (refs.items.length === 0) refs.flow = false
        document.setIn(['refs', name], login)
        const next = document.toString({ lineWidth: 0 })
        // Such as with an anchor that another entry uses.
        if (!isDeepStrictEqual(parsed(next, FILES.logins).value, { ...all, refs: { ...all.refs, [name]: login } }))
          throw refused(`${FILES.logins} is written in a way that this change would break: change it by hand`)
        replace(before?.path ?? loginsFile, next, () => {
          step()
          const now = read(loginsFile, FILES.logins)
          if (now?.path !== before?.path || (before && !now!.bytes.equals(before.bytes)) || (!before && lstatSync(loginsFile, { throwIfNoEntry: false })))
            throw refused('The stored logins were changed by somebody else meanwhile: press Check again.')
        })
      },
    }
  }

  function saved(): Record<string, Saved> {
    const found = read(savedFile, FILES.saved)
    if (!found) return {}
    let value: unknown
    try {
      value = JSON.parse(found.bytes.toString())
    } catch {}
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw refused(`${FILES.saved} is not as the dashboard wrote it`)
    return value as Record<string, Saved>
  }
  function note(entries: Record<string, Saved>): void {
    mkdirSync(dirname(savedFile), { recursive: true, mode: 0o700 })
    replace(savedFile, `${JSON.stringify(entries, null, 2)}\n`)
  }

  async function check(ref: string, text: string, askHost: AskHost, signal: AbortSignal, endsAt: number): Promise<{ said: string; at: string }> {
    const row = ref.split('/')[0] as Row
    const accounts = Object.hasOwn(SITES, row) ? accountsOf(row) : []
    const account = accounts.find((one) => one.ref === ref)
    if (!account) throw refused('The settings list no such website Account.')
    const cookie = cookieOf(text, row)
    const logins = stored()
    const kept = saved()
    const site = SITES[row]
    const ask = (one: Account, login: string, until: AbortSignal) => whose(row, one, login, until, http)
    const found = await ask(account, cookie, signal)
    if (found === 'refused') throw refused(`${site} refused this login. Sign in there again and copy it anew.`)
    if (found === 'unasked')
      throw refused(`The check could not be made: look at the ${row === 'muse-website' ? 'muse-cli' : 'machine'} and the settings of this Account.`)
    if (found === 'unanswered') throw refused(`${site} did not answer the check. Press Check again later.`)
    if (found.email === undefined && found.person === undefined) throw refused(`${site} did not say whose login this is, so it was not stored.`)
    const own = account.email !== undefined && found.email !== undefined && sameEmail(found.email, account.email)
    if (found.email !== undefined && account.email !== undefined && !own) throw refused('That login has another email than this Account.')

    // Two Accounts of one stored login are one person on purpose.
    const others = accounts.filter((one) => one.ref !== ref && one.cookiesRef !== account.cookiesRef)
    // One that hangs leaves the press time to go on without its answer. Where little is left, half of it is for the questions.
    const left = Math.max(0, endsAt - performance.now())
    const limit = AbortSignal.any([signal, AbortSignal.timeout(Math.floor(Math.max(left - REST_MS, left / 2)))])
    const asked = await Promise.all(
      others.map(async (one): Promise<[Account, Exclude<Whose, string>]> => {
        if (one.email !== undefined && found.email !== undefined) return [one, { email: one.email }]
        const login = logins.of(one.cookiesRef)
        const said = login ? await ask(one, login, limit) : 'refused'
        const before = kept[one.ref]?.person
        return [one, typeof said === 'object' ? said : before === undefined ? {} : { person: before }]
      }),
    )
    // A masked email is the declared one where that fits.
    const email = own ? account.email : found.email
    const holder = asked.find(
      ([, said]) =>
        (found.person !== undefined && said.person === found.person) || (email !== undefined && said.email !== undefined && sameEmail(said.email, email)),
    )
    if (holder) throw refused(`That is the login of ${holder[0].ref}, another Account.`)

    // Asked before the write, so that what the Host says of the new login is not taken for what it said of the old one.
    const rest = restOf((await askHost()).find((one) => one.ref === ref)) ?? ''
    if (signal.aborted) throw refused(`${site} did not answer the check. Press Check again later.`)
    logins.put(account.cookiesRef, cookie)
    const at = new Date(now()).toISOString()
    const another = found.person !== undefined && kept[ref]?.person !== undefined && kept[ref].person !== found.person
    const said = `Signed in${another ? ', as another person than before' : ''}. The next Work uses it.`
    try {
      // Read anew: what the Host said of another Account during the check stays.
      const last = saved()
      const people = asked.flatMap(([one, { person }]) => (person === undefined ? [] : [[one.ref, { ...last[one.ref], person }] as const]))
      note({ ...last, ...Object.fromEntries(people), [ref]: { at, rest, ...(found.person === undefined ? {} : { person: found.person }) } })
    } catch {
      return { said: `${said} The dashboard could not note it, and may go on asking.`, at }
    }
    return { said, at }
  }

  /** What a view shows of the Accounts that have a new login of which the Host has said nothing yet; what it said ends that. */
  function shown(view: Partial<View>): Partial<View> {
    const { at: read, accounts, signedOut } = view
    if (!read || !accounts || !signedOut) return view
    let entries: Record<string, Saved>
    try {
      entries = saved()
    } catch {
      return view
    }
    const rests = new Map(accounts.map((one) => [one.ref, one.rest]))
    const since = new Map(signedOut.map((one) => [one.account, one.since]))
    const waiting = new Map<string, string>()
    let ended = false
    for (const [ref, one] of Object.entries(entries)) {
      if (one?.at === undefined || one.rest === undefined) continue
      const after = Date.parse(read) >= Date.parse(one.at)
      const rest = rests.get(ref)
      const out = since.has(ref) || rest !== undefined
      const again = (rest !== undefined && rest !== one.rest) || Date.parse(since.get(ref) ?? '') > Date.parse(one.at)
      if (after && (again || (!out && !view.signedOutLeft))) {
        delete one.rest
        ended = true
      } else if (out) waiting.set(ref, one.at)
    }
    try {
      if (ended) note(entries)
    } catch {
      // The next view says it again.
    }
    if (waiting.size === 0) return view
    return {
      ...view,
      signedOut: signedOut.filter(({ account }) => !waiting.has(account)),
      accounts: accounts.map((account) =>
        waiting.has(account.ref)
          ? { ...account, state: 'blind' as const, until: undefined, signedOutSince: undefined, saved: waiting.get(account.ref) }
          : account,
      ),
    }
  }

  return {
    shown,
    /** Whether the Host may still say something of a login that was stored here. */
    waits(): boolean {
      try {
        return Object.values(saved()).some((one) => one?.rest !== undefined)
      } catch {
        return false
      }
    },
    /** One press on Check: the status and the answer. */
    async press({ ref, login }: Record<string, unknown>, askHost: AskHost): Promise<[number, { said: string; at: string } | { refused: string }]> {
      if (typeof ref !== 'string' || typeof login !== 'string') return [400, { refused: 'a ref and a login are texts' }]
      if (checking) return [409, { refused: 'Another login is being checked. Press Check again when that is done.' }]
      const stop = new AbortController()
      const endsAt = performance.now() + CHECK_MS
      const done = check(ref, login, askHost, AbortSignal.any([stop.signal, AbortSignal.timeout(CHECK_MS)]), endsAt).finally(() =>
        endLoginChecks().catch(() => {}),
      )
      checking = { done, stop }
      try {
        return [200, await done]
      } catch (error) {
        // Any other error can quote what it was given.
        return [422, { refused: error instanceof NoLogin || error instanceof Refused ? error.message : 'The check failed, and nothing was stored.' }]
      } finally {
        checking = undefined
      }
    },
    /** Ends a check that runs and what an earlier one left behind. */
    async stop(): Promise<void> {
      checking?.stop.abort()
      await checking?.done.catch(() => {})
      await endLoginChecks()
    },
  }
}
export type Logins = ReturnType<typeof createLogins>
