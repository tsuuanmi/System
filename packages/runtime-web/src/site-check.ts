/**
 * The Site checker: which bindings of a Site's UI map still hold on the live Site, and a structure-only snapshot to repair
 * the map from. It is deterministic and read-only: it opens the Site's home in one tab of the Account's browser and looks;
 * it never types, sends, selects a model or changes a setting (the model menu is opened and closed again, as `observeModel`
 * does). It repairs nothing: a person or an agent edits the map from its report (`.agents/skills/site-map/SKILL.md`).
 *
 * Run it as `node packages/runtime-web/src/site-check.ts --map <file.ui.yaml> --profile <dir>` (`--help` says the rest).
 */
import { spawn } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { Page } from 'patchright-core'
import {
  bindingProblems,
  bindings,
  bindsPower,
  homeUrl,
  loadUiMap,
  pageDiagnostics,
  powerReading,
  ProviderError,
  type Binding,
  type PageDiagnostics,
  type UiMap,
} from './driver/index.ts'
import { navigationMs, procedureMap, webDefaults, type WebConfig } from './config.ts'
import { BrowserSession } from './session.ts'
import { holderText } from './launch.ts'
import { siteIdOf, type Site } from './sites.ts'
import { proceduresOf } from './turn.ts'

export type SiteAuth = 'signed-in' | 'signed-out' | 'challenge' | 'error-page' | 'unknown'

export interface SiteBindingCheck {
  /** Where the map names it (a dotted path, as `bindings` has it). */
  role: string
  kind: 'state' | 'action' | 'element'
  /** The id of the state, action or element the map names for the role. */
  id: string
  required: boolean
  /**
   * `ok`: it resolves (an element), its target resolves (an action) or it could be evaluated (a state; `reason` says whether it holds);
   * `drifted`: the map defines it and it does not hold where it must; `missing`: a required binding the map does not define;
   * `unchecked`: it cannot be checked from a signed-in home without sending, and `reason` says why.
   */
  status: 'ok' | 'drifted' | 'missing' | 'unchecked'
  /** An element (or an action's target): how many visible elements the winning candidate matched. */
  matched?: number
  /** An element (or an action's target): the index, in the map's order, of the candidate that matched. Above 0 means the earlier ones match nothing now. */
  candidate?: number
  /** A state: `holds` or `does not hold`; otherwise why it is drifted, missing or unchecked, or a note on an `ok`. */
  reason?: string
}

export interface SiteCheckReport {
  schema: 'site-check@1'
  /** The Site's id (its map file's name). */
  site: string
  uiRevision: string
  mapHash: string
  /** The page the check ended on, without its query. */
  url: string
  /** ISO time of the check. */
  checkedAt: string
  auth: SiteAuth
  bindings: SiteBindingCheck[]
  /** The names the model menu offers; null when the map binds no menu or the list could not be read. */
  models: string[] | null
  /** The number of Power levels the status reads; null when the map binds no Power control or it could not be read. */
  powerLevels: number | null
  /** The roles that drifted or are missing. */
  drifted: string[]
  /** The page's structure, present when something drifted or the page is not the signed-in one. */
  snapshot?: PageDiagnostics
}

export interface SiteCheckOptions {
  site: Site
  web: WebConfig
  session: BrowserSession
  signal?: AbortSignal
}

type Procedures = ReturnType<typeof proceduresOf>

/** The `auth` value a role stands for; `auth.loginPage` is the sign-in page itself, which is no outcome of its own. */
const AUTH_OF: Record<string, SiteAuth | undefined> = {
  'auth.signedIn': 'signed-in',
  'auth.signedOut': 'signed-out',
  'auth.challenge': 'challenge',
  'auth.errorPage': 'error-page',
  'auth.loginPage': undefined,
}
/** Roles that only exist inside the open model menu; `model.open` is outside it. */
const inMenu = (role: string): boolean => role.startsWith('model.') && role !== 'model.open'
/** The roles that need the second view of the menu (the model list) when the map has an action to show it. */
const LIST_VIEW = new Set(['model.option', 'model.selected'])

interface Probe {
  ok: boolean
  matched?: number
  candidate?: number
  reason?: string
}

const firstLine = (text: string): string => text.split('\n')[0]!.trim()
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
/** An error the page explains, as opposed to an abort or a page that is gone, which end the check. */
const pageError = (error: unknown): error is ProviderError => error instanceof ProviderError && error.kind !== 'aborted' && error.kind !== 'session_broken'

/** Whether an element resolves now, as the engine resolves it (the first candidate with one visible match, or any for `many`), and if not, what each candidate finds. */
async function probe(procedures: Procedures, map: UiMap, id: string): Promise<Probe> {
  const spec = map.elements[id]!
  let counts: Awaited<ReturnType<Procedures['engine']['matches']>>
  try {
    counts = await procedures.engine.matches(id)
  } catch (error) {
    if (error instanceof ProviderError) throw error
    return { ok: false, reason: `its candidates could not be evaluated: ${firstLine((error as Error).message)}` }
  }
  if (!counts) return { ok: false, reason: `its scope ${spec.scope} matches nothing` }
  const many = spec.cardinality === 'many'
  const winner = counts.findIndex((c) => (many ? c.shown >= 1 : c.shown === 1))
  if (winner >= 0)
    return {
      ok: true,
      matched: counts[winner]!.shown,
      candidate: winner,
      ...(winner > 0 ? { reason: `candidates 0..${winner - 1} match nothing now; candidate ${winner} matches` } : {}),
    }
  const ambiguous = counts.findIndex((c) => c.shown > 1)
  if (ambiguous >= 0) return { ok: false, reason: `candidate ${ambiguous} matches ${counts[ambiguous]!.shown} visible elements, exactly one is needed` }
  const hidden = counts.findIndex((c) => c.found > 0)
  if (hidden >= 0) return { ok: false, reason: `candidate ${hidden} matches ${counts[hidden]!.found} element(s), none visible` }
  return { ok: false, reason: `none of its ${counts.length} candidate(s) matches anything` }
}

/** Probe every id until each resolves or `ms` has passed: what is not there yet (a page still painting) gets that long, once, for all of them. */
async function probeAll(
  procedures: Procedures,
  map: UiMap,
  ids: string[],
  ms: number,
  pollMs: number,
  /** Ids that count as settled when they do not resolve: a target that has a resolving fallback. */
  excused: (id: string, found: Map<string, Probe>) => boolean = () => false,
): Promise<Map<string, Probe>> {
  const found = new Map<string, Probe>()
  const deadline = Date.now() + ms
  for (;;) {
    for (const id of ids) if (!found.get(id)?.ok) found.set(id, await probe(procedures, map, id))
    if (ids.every((id) => found.get(id)!.ok || excused(id, found)) || Date.now() >= deadline) return found
    await wait(pollMs)
  }
}

/** The element a role is checked by: itself for an element, the target for an action. */
const elementOf = (map: UiMap, b: Binding): string => (b.kind === 'element' ? b.id : map.actions[b.id]!.target)

/** Check `site`'s map against the live Site, on one tab of `session`. Nothing is typed, sent or selected. */
export async function siteCheck(options: SiteCheckOptions): Promise<SiteCheckReport> {
  const { site, web, session, signal } = options
  const tab = await session.tab(signal)
  const procedures = proceduresOf(tab.page, web, site.map)
  try {
    const report = await check(site, web, procedureMap(web, site.map), tab.page, procedures, signal)
    tab.check()
    return report
  } finally {
    procedures.dispose()
    await tab.release()
  }
}

async function check(site: Site, web: WebConfig, map: UiMap, page: Page, procedures: Procedures, signal: AbortSignal | undefined): Promise<SiteCheckReport> {
  const { engine } = procedures
  // A bare origin (`--url` of a local fake) is opened at the map's home.
  const given = new URL(web.url)
  const home = given.pathname === '/' && !given.search ? homeUrl(map, given.origin) : given.href
  await page.goto(home, { waitUntil: 'domcontentloaded', timeout: navigationMs(web) })
  let result = await procedures.checkAuth()
  if (result.status === 'failed' && result.evidence.auth === 'error-page') {
    // As a turn does: the Site's own error page gets one more load.
    await page.reload({ waitUntil: 'domcontentloaded' })
    result = await procedures.checkAuth()
  }
  const auth = (['signed-in', 'signed-out', 'challenge', 'error-page'] as const).find((value) => value === result.evidence.auth) ?? 'unknown'

  // The Account's mode as the page shows it, read now and again before the page closes: an action that changed it is the map's defect.
  let lastAction: string | undefined
  const act = async (id: string): Promise<void> => {
    lastAction = id
    await engine.act(id)
  }
  const modeIds = map.modes ? [map.modes.required, ...(map.modes.forbidden ?? [])] : []
  const readModes = async (): Promise<string[]> =>
    Promise.all(
      modeIds.map(async (id) => {
        try {
          return `${id}: ${(await engine.state(id)) ? 'holds' : 'does not hold'}`
        } catch (error) {
          if (!pageError(error)) throw error
          return `${id}: unreadable`
        }
      }),
    )
  const modesBefore = auth === 'signed-in' ? await readModes() : undefined

  const list = bindings(map)
  const checks = new Map<string, SiteBindingCheck>()
  const put = (b: Binding, patch: Pick<SiteBindingCheck, 'status'> & Partial<SiteBindingCheck>): void => {
    checks.set(b.role, { role: b.role, kind: b.kind, id: b.id, required: b.required, ...patch })
  }
  const stateCheck = async (b: Binding): Promise<Pick<SiteBindingCheck, 'status' | 'reason'>> => {
    signal?.throwIfAborted()
    try {
      return { status: 'ok', reason: (await engine.state(b.id)) ? 'holds' : 'does not hold' }
    } catch (error) {
      if (!pageError(error)) throw error
      return { status: 'drifted', reason: firstLine(error.message) }
    }
  }
  const undefinedBinding = (b: Binding): void =>
    put(
      b,
      b.required ? { status: 'missing', reason: 'a required binding the map does not define' } : { status: 'unchecked', reason: 'the map does not define it' },
    )

  // The sign-in states are checked on any page; what the Procedures found must be consistent with them.
  for (const b of list.filter((x) => x.role.startsWith('auth.'))) {
    if (!b.bound) {
      undefinedBinding(b)
      continue
    }
    const now = await stateCheck(b)
    if (b.role === 'auth.loginPage' && auth === 'signed-in')
      put(b, { status: 'unchecked', reason: 'the sign-in page itself, which a signed-in Account does not see' })
    else if (auth === 'unknown' && b.role === 'auth.signedIn')
      put(b, { status: 'drifted', reason: 'the page showed neither the app nor a sign-in page in time' })
    else if (AUTH_OF[b.role] === auth && now.reason === 'does not hold')
      put(b, { status: 'drifted', reason: `the page was read as ${auth}, but this state does not hold now` })
    else put(b, now)
  }

  let models: string[] | null = null
  let powerLevels: number | null = null
  const rest = list.filter((b) => !b.role.startsWith('auth.'))
  if (auth !== 'signed-in') {
    for (const b of rest) put(b, { status: 'unchecked', reason: 'not signed in' })
  } else {
    const { answerPollMs: pollMs, resolveMs } = map.settings
    const outside: Binding[] = []
    const menu: Binding[] = []
    for (const b of rest) {
      if (b.role.startsWith('answer.')) put(b, { status: 'unchecked', reason: 'no answer on a signed-in home page' })
      else if (b.role.startsWith('attach.')) put(b, { status: 'unchecked', reason: 'shown only while a pasted body is being attached' })
      else if (!b.bound) undefinedBinding(b)
      else if (b.kind === 'state') put(b, await stateCheck(b))
      else if (inMenu(b.role)) menu.push(b)
      else outside.push(b)
    }
    /**
     * An element or action role from the probes: an action is checked by its target and never performed. A target the Site shows only
     * once there is something to act on (Send, with an empty composer) cannot be checked without typing: when the action has a
     * fallback that resolves, it is unchecked, not drifted.
     */
    const settle = (b: Binding, found: Map<string, Probe>): void => {
      const p = found.get(elementOf(map, b))!
      if (p.ok) return put(b, { status: 'ok', matched: p.matched!, candidate: p.candidate!, ...(p.reason ? { reason: p.reason } : {}) })
      if (b.kind !== 'action') return put(b, { status: 'drifted', reason: p.reason! })
      const via = map.actions[b.id]!.fallback?.on
      if (via && found.get(via)?.ok)
        return put(b, {
          status: 'unchecked',
          reason: `its target ${elementOf(map, b)} may show only once there is text to send, which a check never types; the fallback ${via} resolves`,
        })
      put(b, { status: 'drifted', reason: `${p.reason} (target ${elementOf(map, b)})` })
    }
    const read = async (group: Binding[]): Promise<void> => {
      const ids = group.flatMap((b) => [elementOf(map, b), ...(b.kind === 'action' && map.actions[b.id]!.fallback ? [map.actions[b.id]!.fallback!.on] : [])])
      const fallbacks = new Map(
        group.flatMap((b) => (b.kind === 'action' && map.actions[b.id]!.fallback ? [[elementOf(map, b), map.actions[b.id]!.fallback!.on] as const] : [])),
      )
      const found = await probeAll(
        procedures,
        map,
        [...new Set(ids)],
        resolveMs,
        pollMs,
        (id, seen) => !!fallbacks.get(id) && !!seen.get(fallbacks.get(id)!)?.ok,
      )
      for (const b of group) settle(b, found)
    }
    await read(outside)

    // The model menu: opened, read, and closed again; what lives inside it is checked while it is open.
    const { model } = map
    const fail = (b: Binding, reason: string): void => put(b, { status: 'drifted', reason })
    if (menu.length && !(map.actions[model.open] && map.actions[model.close] && map.elements[model.menu])) {
      for (const b of menu) fail(b, 'the map does not define the actions that open and close the model menu')
    } else if (menu.length) {
      const byRole = new Map(menu.map((b) => [b.role, b]))
      const showList = byRole.has('model.showModels')
      const first = menu.filter((b) => !LIST_VIEW.has(b.role) || !showList)
      const second = menu.filter((b) => !first.includes(b))
      const reached = new Set<string>()
      try {
        if ((await engine.count(model.menu)) === 0) await act(model.open)
        await read(first)
        for (const b of first) reached.add(b.role)
        if (bindsPower(site.map) && checks.get('model.powerStatus')?.status === 'ok') {
          const text = await engine.text(model.powerStatus).catch(() => '')
          powerLevels = powerReading(map, text)?.total ?? null
        }
        // The list view is reached through the action; one whose target is gone cannot be tried, and what it reveals is not reached.
        if (showList && checks.get('model.showModels')?.status === 'ok') {
          await act(model.showModels)
          await read(second)
          for (const b of second) reached.add(b.role)
        }
        if (checks.get('model.option')?.status === 'ok') models = (await engine.texts(model.option)).map(firstLine).filter(Boolean)
      } catch (error) {
        if (!pageError(error)) throw error
        const why = `the model menu could not be driven: ${firstLine(error.message)}`
        const opening = list.find((b) => b.role === 'model.open')
        if (opening && !reached.size) fail(opening, why)
        for (const b of menu) if (!reached.has(b.role)) fail(b, why)
      }
      if (showList && checks.get('model.showModels')?.status !== 'ok') {
        for (const b of second) if (!checks.has(b.role)) fail(b, `its view is reached by ${model.showModels}, which does not hold`)
      }
      // Whatever happened, the menu is closed again, and a menu that stays open is the close action's drift.
      try {
        if ((await engine.count(model.menu)) > 0) await act(model.close)
      } catch (error) {
        if (!pageError(error)) throw error
        fail(byRole.get('model.close') ?? list.find((b) => b.role === 'model.close')!, `the model menu did not close: ${firstLine(error.message)}`)
      }
    }
  }

  if (modesBefore) {
    const modesAfter = await readModes()
    const changed = modesAfter.flatMap((now, i) => (now === modesBefore[i] ? [] : [`${now} (was ${modesBefore[i]!.split(': ')[1]})`]))
    if (changed.length) throw new Error(`the check changed the Account: ${changed.join('; ')}; the last action it ran was ${lastAction ?? 'none'}`)
  }

  const done = list.map((b) => checks.get(b.role)!)
  const drifted = done.filter((c) => c.status === 'drifted' || c.status === 'missing').map((c) => c.role)
  const at = new URL(page.url())
  // The whole page with its class names: what a selector is repaired from. A failure's evidence keeps less (driver/diagnostics.ts).
  const snapshot =
    drifted.length || auth !== 'signed-in' ? await pageDiagnostics(page, map, { chars: Infinity, classes: true }).catch(() => undefined) : undefined
  return {
    schema: 'site-check@1',
    site: site.id,
    uiRevision: map.uiRevision,
    mapHash: map.hash,
    url: `${at.origin}${at.pathname}`,
    checkedAt: new Date().toISOString(),
    auth,
    bindings: done,
    models,
    powerLevels,
    drifted,
    ...(snapshot ? { snapshot } : {}),
  }
}

/** What the CLI needs of a subprocess service, over `node:child_process`: it runs without a Host, so there is no `ctx.subprocess`. Xvfb is started through it, in a group of its own. */
function directSubprocess(): SubprocessRuntime {
  return {
    spawn(spec: { argv: readonly string[]; cwd: string; env?: NodeJS.ProcessEnv; graceMs: number }) {
      const child = spawn(spec.argv[0]!, spec.argv.slice(1), { cwd: spec.cwd, env: spec.env, detached: true, stdio: 'ignore' })
      const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolveDone, reject) => {
        child.once('error', reject)
        child.once('close', (exitCode, signal) => resolveDone({ exitCode, signal }))
      })
      done.catch(() => undefined)
      const group = (signal: NodeJS.Signals): void => {
        try {
          process.kill(-child.pid!, signal)
        } catch {
          // Already gone.
        }
      }
      return {
        done,
        terminate() {
          group('SIGTERM')
          setTimeout(() => group('SIGKILL'), spec.graceMs).unref()
        },
        async waitForExit() {
          await done.catch(() => undefined)
          return true
        },
      }
    },
  } as unknown as SubprocessRuntime
}

const USAGE = `usage: site-check --map <file.ui.yaml> --profile <chrome profile dir> [--url <url>] [--chrome <path>] [--json]
  --map      the Site's UI map (shipped or the operator's); the Site's id is the file's name before .ui.yaml
  --profile  the Account's Chrome profile (its signed-in session); no other Chrome may hold it
  --url      the Site's home when it is not the map's origin (a local fake)
  --chrome   the Chrome to run
  --json     print the report as JSON (schema site-check@1) instead of a table
exit 0: nothing drifted and the Account is signed in; 1: something drifted or it is not signed in; 2: it could not run`

const table = (report: SiteCheckReport): string => {
  const width = Math.max(...report.bindings.map((b) => b.role.length))
  const lines = [
    `${report.site}  revision ${report.uiRevision}  map ${report.mapHash}  auth ${report.auth}`,
    ...report.bindings.map((b) => {
      const where = b.matched === undefined ? '' : ` [${b.matched} match(es), candidate ${b.candidate}]`
      return `${b.status.padEnd(9)} ${b.role.padEnd(width)} ${b.id}${where}${b.reason ? `  ${b.reason}` : ''}`
    }),
    `models: ${report.models ? report.models.join(', ') : 'unknown'}`,
    `power levels: ${report.powerLevels ?? 'unknown'}`,
    report.drifted.length ? `drifted: ${report.drifted.join(', ')}` : 'drifted: none',
  ]
  return `${lines.join('\n')}\n`
}

interface Io {
  out: (text: string) => void
  err: (text: string) => void
}

/** The CLI: its exit code. Arguments are read with `parseArgs`; nothing it prints is parsed. */
export async function main(argv: string[], io: Io = { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) }): Promise<number> {
  let values: { map?: string; profile?: string; url?: string; chrome?: string; json?: boolean; help?: boolean }
  try {
    values = parseArgs({
      args: argv,
      options: {
        map: { type: 'string' },
        profile: { type: 'string' },
        url: { type: 'string' },
        chrome: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean' },
      },
      strict: true,
    }).values
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}\n`)
    return 2
  }
  if (values.help) {
    io.out(`${USAGE}\n`)
    return 0
  }
  if (!values.map || !values.profile) {
    io.err(`--map and --profile are required\n${USAGE}\n`)
    return 2
  }
  const file = resolve(values.map)
  const id = siteIdOf(file)
  if (!id) {
    io.err(`${file} is not named <site>.ui.yaml (or .ui.yml, .ui.json): the Site's id is taken from the name\n`)
    return 2
  }
  let site: Site
  try {
    const map = loadUiMap(readFileSync(file, 'utf8'))
    const problems = bindingProblems(map)
    if (problems.length) throw new Error(`the map does not bind the Procedures: ${problems.join('; ')}`)
    site = { id, map, file }
  } catch (error) {
    io.err(`${file}: ${firstLine((error as Error).message)}\n`)
    return 2
  }
  const web: WebConfig = {
    ...webDefaults(resolve(values.profile), site.map),
    ...(values.url ? { url: values.url } : {}),
    ...(values.chrome ? { executablePath: values.chrome } : {}),
  }
  const session = new BrowserSession({ web, subprocess: directSubprocess() })
  const stop = new AbortController()
  const interrupt = (): void => stop.abort(new Error('interrupted'))
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    const holder = session.foreignHolder()
    if (holder !== undefined) {
      io.err(
        `the profile ${web.profileDir} is held by ${holderText(web.profileDir, holder)}; stop what runs on the Account (see system workers) and try again\n`,
      )
      return 2
    }
    const report = await siteCheck({ site, web, session, signal: stop.signal })
    io.out(values.json ? `${JSON.stringify(report, null, 2)}\n` : table(report))
    return report.auth === 'signed-in' && report.drifted.length === 0 ? 0 : 1
  } catch (error) {
    io.err(`the check could not run: ${(error as Error).message}\n`)
    return 2
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

// Run as a script (`node src/site-check.ts`, or the built `lib/site-check.js`), never when imported.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2))
