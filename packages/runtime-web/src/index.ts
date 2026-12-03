/**
 * The `runtime-web` row: the `web` Runtime (WW2a). It owns its Accounts in its own row's `config.accounts` (ADR-0018 decision 3), checks each, registers
 * its Worker (sign-in and recheck are the Worker's own, found by its ref) and lists it in the Worker registry; it reads no other Runtime's config.
 * With the row off nothing of this package is loaded and there are no `web` Accounts.
 */
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { shippedMap, shippedMapProblem } from './driver/index.ts'
import { lazyVersion } from '@system/attempt'
import type { Artifacts } from '@system/artifacts/contract'
import { systemPath, type Capabilities, type RemoteSignIn, type SignInReport, type SignInStep, type WorkerStatus } from '@system/work/contract'
import { SITES, offeredTiers, webDefaults, webWorker, type WebConfig } from './chatgpt.ts'
import { webLogin } from './chatgpt-login.ts'
import { discoverChrome } from './chrome.ts'
import { XVFB_MISSING, findXvfb } from './display.ts'
import { AccountHealth, HEALTH_DEFAULTS, unavailableReason, type HealthSettings } from './health.ts'
import { recheck, type RecheckReport } from './recheck.ts'
import { startRemoteLogin, type RemoteSession } from './remote-login.ts'

export const name = 'system-runtime-web'
export const inject = ['capabilities', 'artifacts', 'subprocess']

/** What the web Runtime can do, declared here and not granted in the profile (nm-1): a web Account's capabilities are these plus the Roles and Tiers its profile entry grants. The CLI Runtimes' abilities are runtime-cli's. */
const WEB_ABILITIES = ['web.search', 'web.browse'] as const

/** The `web` settings of an Account entry; the row validates them and fills the defaults. */
export interface WebAccountSettings {
  /** The Chrome profile (the signed-in session), relative to $DSH_HOME/system unless absolute; default `web/<site>/<name>`. */
  profileDir?: string
  /** Open each attempt in a temporary chat (default true). */
  temporaryChat?: boolean
  /** The page to open (default https://chatgpt.com/). */
  url?: string
  /** The Chrome to drive; default `CHROME_PATH`, a system Chrome (found on `PATH`) as new as the engine's Chromium, else the pinned Chrome for Testing, installed under $DSH_HOME/system/browsers on first use. */
  chromePath?: string
  /** Seconds per stage, all optional with generous defaults (see `TIMEOUT_DEFAULTS` in chatgpt.ts): `load`, `answer`, `mode` are how long nothing may move; `backstop`, `loadBackstop`, `launch`, `launchGrace`, `attach`, `screenshot`, `diagnostics`, `login`, `remote`; `stable` is how long the answer's text must stay unchanged. */
  timeouts?: Partial<
    Record<
      | 'load'
      | 'answer'
      | 'stable'
      | 'launch'
      | 'launchGrace'
      | 'mode'
      | 'attach'
      | 'backstop'
      | 'loadBackstop'
      | 'screenshot'
      | 'diagnostics'
      | 'login'
      | 'remote'
      | 'sendAck',
      number
    >
  >
  /** Characters (whitespace ignored) the answer may hold outside its output blocks (default 200); more fails the attempt, as an output may be cut short. */
  maxOutsideChars?: number
  /** Seconds an Account cools down after the 1st, 2nd... consecutive site error (default [120, 300]; the last repeats). */
  cooldownSeconds?: number[]
  /** The 1-minute load average above which the Host is busy, so a page timeout is not held against the Account (default twice the CPUs). */
  hostLoad?: number
}

export interface AccountConfig extends WebAccountSettings {
  /** `web/<site>/<name>`. */
  ref: string
  /** The Site (`chatgpt`), which picks the shipped UI map and the defaults. */
  site?: string
  capabilities: string[]
  /** Free text for people; shown in `system workers`. */
  label?: string
  /** Wall-clock limit of one attempt, in minutes; overrides the row's. */
  attemptTimeoutMinutes?: number
  /** A web Account is one Chrome profile: unset or 1. */
  maxConcurrentAttempts?: number
}

export interface Config {
  /** Wall-clock limit of one attempt, in minutes (fractions allowed; default 60). */
  attemptTimeoutMinutes?: number
  accounts?: AccountConfig[]
}

const accountSchema = Schema.object({
  ref: Schema.string().required().description('Unique web account identifier in web/<site>/<name> form.'),
  site: Schema.string().description('Site identifier (such as chatgpt) selecting the shipped UI map and site defaults.'),
  capabilities: Schema.array(Schema.string())
    .required()
    .description('Workflow roles and capabilities granted to this account beyond the web runtime abilities and map tiers.'),
  label: Schema.string().description('Human-readable label shown for this account in system workers.'),
  attemptTimeoutMinutes: Schema.number().description('Optional wall-clock limit in minutes for one attempt on this account, overriding the row default.'),
  maxConcurrentAttempts: Schema.number().description(
    'Maximum concurrent attempts for this account (must be 1 because one Chrome profile is locked per account).',
  ),
  profileDir: Schema.string().description('Chrome profile directory holding the signed-in session, relative to $DSH_HOME/system unless absolute.'),
  temporaryChat: Schema.boolean().description('When true, opens each attempt in a temporary chat (default true).'),
  url: Schema.string().description('Initial site URL to open for this account (default https://chatgpt.com/).'),
  chromePath: Schema.string().description('Path to the Chrome executable to launch instead of auto-discovering system or managed Chrome.'),
  timeouts: Schema.dict(Schema.number())
    .default(undefined as never)
    .description('Per-stage timeout overrides in seconds (such as load, answer, stable, launch, and backstop).'),
  maxOutsideChars: Schema.number().description('Maximum non-whitespace characters allowed in an answer outside its fenced output blocks (default 200).'),
  cooldownSeconds: Schema.array(Schema.number())
    .default(undefined as never)
    .description('Cooldown durations in seconds after consecutive site errors, repeating the last entry (default [120, 300]).'),
  hostLoad: Schema.number().description('One-minute host load average above which a page timeout is attributed to host load rather than the account.'),
})
export const Config: Schema<Config> = Schema.object({
  attemptTimeoutMinutes: Schema.number().description('Row-wide wall-clock limit in minutes for one web attempt (default 60).'),
  accounts: Schema.array(accountSchema).default([]).description('Configured web worker accounts owned and registered by this row.'),
}) as Schema<Config>

/** Why a web Account's Site and ref do not fit, if they do not: its ref is `web/<site>/<name>`. */
function accountProblem(account: Pick<AccountConfig, 'ref' | 'site'>): string | undefined {
  if (!account.site) return 'a web account names its site (site: chatgpt)'
  const [runtime, site, name, ...rest] = account.ref.split('/')
  if (runtime !== 'web' || site !== account.site || !name || rest.length)
    return `the ref ${account.ref} does not match site ${account.site}: a web account is web/<site>/<name>, here web/${account.site}/<name>`
  return undefined
}

export function apply(ctx: Context, config: Config = {}): void {
  const capabilities = ctx.get('capabilities') as Capabilities
  const artifacts = ctx.get('artifacts') as Artifacts
  const subprocess = ctx.get('subprocess') as SubprocessRuntime
  const attempts = systemPath(ctx, 'attempts')
  const webs = new Map<string, { web: WebConfig; health: AccountHealth }>()
  // A notice of a state change goes to the Host's log.
  const logger = ctx.logger('system-runtime-web')
  const log = (line: string) => {
    logger.info(line)
    process.stderr.write(`system host: runtime-web: ${line}\n`)
  }
  const disposers = new Set<() => void>()
  const remotes = new Map<string, RemoteSession>()
  ctx.effect(
    () => () => {
      for (const dispose of [...disposers]) dispose()
    },
    'web worker registrations',
  )
  ctx.effect(
    () => () => {
      for (const remote of remotes.values()) void remote.cancel()
    },
    'remote sign-ins',
  )

  // The Account's registered state: its Chrome profile and health, or why it is not registered.
  const account = (ref: string): { web: WebConfig; health: AccountHealth } => {
    const found = webs.get(ref)
    if (found) return found
    throw new Error(`${ref} is not a registered web account${failed.has(ref) ? `: ${failed.get(ref)}` : ' (system workers)'}`)
  }
  // A registration that failed is remembered with its reason: an operation that comes after it is refused with that.
  const failed = new Map<string, string>()
  const login = async (ref: string, cookies: string | undefined): Promise<SignInReport> =>
    webLogin(subprocess, account(ref).web, { cookies, display: process.env.DISPLAY })
  const loginRemote = async (ref: string): Promise<RemoteSignIn> => {
    const { web } = account(ref)
    if (remotes.has(ref))
      throw new Error(`a remote sign-in of ${ref} is already running: finish it, or cancel it (system workers login ${ref} --remote, then Ctrl-C)`)
    const session = await startRemoteLogin(subprocess, web)
    remotes.set(ref, session)
    void session.done.then(() => {
      if (remotes.get(ref) === session) remotes.delete(ref)
    })
    return { url: session.url, port: session.port, ssh: session.ssh, expiresAt: session.expiresAt }
  }
  const recheckOf = async (ref: string): Promise<RecheckReport> => {
    const { web, health } = account(ref)
    return recheck(subprocess, web, health)
  }
  const loginWait = async (ref: string, cancel: boolean): Promise<SignInReport> => {
    const session = remotes.get(ref)
    if (!session) throw new Error(`no remote sign-in of ${ref} is running`)
    if (cancel) await session.cancel()
    const report = await session.done
    // A successful sign-in does the recheck itself: the Account is ready again only when the checks pass.
    if (!report.signedIn) return report
    const checked = await recheckOf(ref)
    return checked.ready ? report : { ...report, signedIn: false, detail: `signed in, but ${checked.detail}` }
  }

  const register = (entry: AccountConfig) => {
    const problem = accountProblem(entry)
    if (problem) throw new Error(problem)
    // A map that did not load is the same for every account: they are unavailable with that one reason (WW6f).
    const mapProblem = shippedMapProblem()
    if (mapProblem) throw new Error(`the UI map did not load: ${mapProblem}`)
    const site = entry.site!
    if (!(site in SITES)) throw new Error(`unknown site ${site}; the shipped sites are: ${Object.keys(SITES).join(', ')}`)
    if (entry.maxConcurrentAttempts !== undefined && entry.maxConcurrentAttempts !== 1)
      throw new Error('a web account runs one attempt at a time (one Chrome profile); maxConcurrentAttempts must be 1')
    const name = entry.ref.split('/')[2] ?? 'default'
    const system = systemPath(ctx)
    if (!findXvfb()) throw new Error(XVFB_MISSING)
    const browsers = systemPath(ctx, 'browsers')
    const chromePath = entry.chromePath
    const command = discoverChrome(chromePath, { managedDir: browsers }).path
    const profile = entry.profileDir ?? join(system, 'web', site, name)
    const defaults = webDefaults(isAbsolute(profile) ? profile : systemPath(ctx, profile), site)
    const web: WebConfig = {
      ...defaults,
      ...(chromePath ? { executablePath: chromePath } : {}),
      managedDir: browsers,
      temporaryChat: entry.temporaryChat ?? defaults.temporaryChat,
      url: entry.url ?? defaults.url,
      timeouts: { ...defaults.timeouts, ...entry.timeouts },
      maxOutsideChars: entry.maxOutsideChars ?? defaults.maxOutsideChars,
    }
    new URL(web.url)
    for (const [stage, seconds] of Object.entries(web.timeouts)) {
      if (!(typeof seconds === 'number' && seconds > 0)) throw new Error(`timeouts.${stage} is ${seconds}; it must be a number of seconds above 0`)
    }
    if (!(Number.isInteger(web.maxOutsideChars) && web.maxOutsideChars >= 0))
      throw new Error(`maxOutsideChars is ${web.maxOutsideChars}; it must be a whole number of characters, 0 or more`)
    const cooldownSeconds = entry.cooldownSeconds ?? HEALTH_DEFAULTS.cooldownSeconds
    if (!(Array.isArray(cooldownSeconds) && cooldownSeconds.length > 0 && cooldownSeconds.every((n) => typeof n === 'number' && n > 0)))
      throw new Error(`cooldownSeconds is ${JSON.stringify(cooldownSeconds)}; it must be a list of seconds above 0`)
    if (entry.hostLoad !== undefined && !(typeof entry.hostLoad === 'number' && entry.hostLoad > 0))
      throw new Error(`hostLoad is ${entry.hostLoad}; it must be a load average above 0`)
    const attemptTimeoutMinutes = entry.attemptTimeoutMinutes ?? config.attemptTimeoutMinutes
    const healthSettings: HealthSettings = { cooldownSeconds, ...(entry.hostLoad === undefined ? {} : { hostLoad: entry.hostLoad }) }
    // The Account's state lives in its directory, beside the profile, and survives a restart.
    const health = new AccountHealth(web.profileDir, entry.ref, { log, settings: healthSettings })
    const version = lazyVersion(subprocess, command)
    const offered = [...new Set([...entry.capabilities, ...offeredTiers(shippedMap())])]
    const all = [...new Set([...WEB_ABILITIES, ...offered])]
    const worker = webWorker(
      { ref: entry.ref, capabilities: all, command, version, attemptTimeoutMinutes, maxConcurrentAttempts: 1, web, subprocess, health, healthSettings, log },
      artifacts,
      attempts,
    )
    // ADR-0018 decision 2: sign-in and recheck are the Worker's own, found by its ref.
    worker.signIn = (request: SignInStep) =>
      request.step === 'login' ? login(entry.ref, request.cookies) : request.step === 'remote' ? loginRemote(entry.ref) : loginWait(entry.ref, request.cancel)
    worker.recheck = () => recheckOf(entry.ref)
    const off = capabilities.registerWorker(worker)
    const registered = { web, health }
    webs.set(entry.ref, registered)
    const dispose = () => {
      if (!disposers.delete(dispose)) return
      if (webs.get(entry.ref) === registered) webs.delete(entry.ref)
      off()
    }
    disposers.add(dispose)
    return { command, version, capabilities: all, unavailable: () => unavailableReason(health) }
  }

  for (const entry of config.accounts ?? []) {
    // Listed whether or not it registers: `system workers` shows a refused Account with its reason; its Worker, once registered, supplies the same view.
    const status: WorkerStatus = {
      runtime: 'web',
      capabilities: [...new Set([...WEB_ABILITIES, ...entry.capabilities])],
      models: {},
      available: false,
      reason: 'registering',
      ...(entry.label ? { label: entry.label } : {}),
    }
    let version: () => Promise<string> = async () => ''
    let unavailable: () => string | undefined = () => undefined
    disposers.add(
      capabilities.registerListing({
        ref: entry.ref,
        status: () => ({ ...status, ...(unavailable() ? { available: false, reason: unavailable()! } : {}) }),
        quota: async () => ({ unreadable: 'a web account has no quota reader' }),
        version: () => version(),
      }),
    )
    try {
      const registered = register(entry)
      status.available = true
      status.reason = 'registered'
      status.command = registered.command
      status.capabilities = registered.capabilities
      version = registered.version
      unavailable = registered.unavailable
    } catch (error) {
      status.reason = (error as Error).message
      failed.set(entry.ref, status.reason)
    }
  }
}
