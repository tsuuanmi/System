/**
 * The core of a Website Worker (ADR-0026): one request to a Site, one response. Both follow the standard this package
 * names for it, OpenAI's Responses API (`POST /v1/responses`): the request's `model`, `reasoning.effort`,
 * `instructions`, `input` and `store`; the response's `status`, `output`, `output_text` and `error.code`. What a
 * website adds is the `site` and the answer's code blocks. A failure is never thrown: it is a response
 * with `status: failed` and one of the codes of `AskErrorCode`, whatever the Site.
 */
import { randomUUID } from 'node:crypto'
import { errors, type Page } from 'patchright-core'
import { launchTimeoutMs, navigationMs, TimedOut, type WebConfig } from './config.ts'
import { ProviderError, type PowerTier, type ProviderErrorKind } from './driver/index.ts'
import { createEvidence, type Evidence } from './evidence.ts'
import { Failure } from './failure.ts'
import type { BrowserSession, Tab } from './session.ts'
import type { Site } from './sites.ts'
import { genericTurn } from './turn.ts'

/** How much the Site should think, by the position of its levels: the lowest, the middle one, the highest. */
export type Effort = 'low' | 'medium' | 'high'
const TIER: Record<Effort, PowerTier> = { low: 'economy', medium: 'standard', high: 'frontier' }
const EFFORTS = Object.keys(TIER) as Effort[]
/** The effort that asks for a tier's level. */
export const effortOf = (tier: PowerTier): Effort => EFFORTS.find((effort) => TIER[effort] === tier)!

export interface AskRequest {
  /** The Site to ask, by its id. One Account is on one Site: absent, that one; any other is refused as `invalid_request`. */
  site?: string
  /** The model, by the name the Site's menu shows; absent, the one the Site has selected stays. */
  model?: string
  /** Absent, the middle level when the Site has levels. */
  reasoning?: { effort?: Effort }
  /** Typed into the composer before `input`, when given: then `input` is pasted after them in the same message, and the Site may turn a long paste into an attachment. */
  instructions?: string
  /** The message; typed when there are no `instructions`. */
  input: string
  /** `false` asks in a temporary chat (no history, no memory); absent, as the Account is set. */
  store?: boolean
}

/**
 * Why a request failed, the same for every Site.
 * `timeout`: a stage ran out of time. `signed_out`: the Site shows its sign-in wall. `challenge`: the Site shows a
 * check only a person passes. `rate_limited`: the Site says the Account is over its limit. `site_error`: the Site
 * showed its own error in place of the app or the answer (retryable later). `ui_drift`: the page no longer matches the
 * UI map. `attach_failed`: the Site did not take the pasted text. `invalid_request`: the request itself (a Site
 * the Account is not on, a model the Site does not offer, a prompt over the Site's size). `send_unknown`: the prompt
 * may have been sent and nothing shows it; it is never sent again. `browser_failed`: Chrome did not start, or ended.
 * `failed`: anything else.
 */
export type AskErrorCode =
  | 'timeout'
  | 'signed_out'
  | 'challenge'
  | 'rate_limited'
  | 'site_error'
  | 'ui_drift'
  | 'attach_failed'
  | 'invalid_request'
  | 'send_unknown'
  | 'browser_failed'
  | 'failed'

export interface AskError {
  code: AskErrorCode
  /** The `ProviderError` kind it came from, when one caused the failure. */
  kind?: ProviderErrorKind
  message: string
  /** The stage that failed, when one had begun. */
  stage?: string
}

export interface AskResponse {
  object: 'response'
  id: string
  /** Unix seconds. */
  created_at: number
  status: 'completed' | 'failed' | 'cancelled'
  /** The Site's id. */
  site: string
  /** The model the page showed for the request, when it could be read. */
  model: string | null
  /** The level the page showed once it was selected, when the Site has levels. */
  reasoning: { effort: Effort | null; level: string | null }
  error: AskError | null
  /** The answer as one message, as the Responses API lists it; its links are the annotations. */
  output: Array<{
    type: 'message'
    role: 'assistant'
    content: Array<{ type: 'output_text'; text: string; annotations: Array<{ type: 'url_citation'; url: string }> }>
  }>
  /** The answer's rendered text; empty unless `completed`. */
  output_text: string
  /** The answer's code blocks with the label each one shows, verbatim. */
  blocks: Array<{ label: string; code: string }>
  /** The conversation's address, when the request reached a page. */
  url: string | null
}

export interface AskDeps {
  site: Site
  web: WebConfig
  session: BrowserSession
  /** How messages name the Account: its ref; absent, the Site's id. */
  label?: string
}

export interface AskOptions {
  signal?: AbortSignal
  /** The response's id; absent, a random one. */
  id?: string
  /** The record the stages are written to; absent, one kept in memory only. */
  evidence?: Evidence
  note?: (line: string) => void
  /** Runs on the page of a failed request before its tab closes: the caller's screenshot and snapshot. */
  onFailure?: (page: Page) => Promise<void>
}

const CODE_OF_KIND: Partial<Record<ProviderErrorKind, AskErrorCode>> = {
  reauth_required: 'signed_out',
  challenge: 'challenge',
  quota_exhausted: 'rate_limited',
  overloaded: 'site_error',
  ui_drift: 'ui_drift',
  invalid_input: 'invalid_request',
  config_error: 'invalid_request',
  timeout: 'timeout',
  provider_stalled: 'timeout',
}

/** The error of a response, from what ended the request; it reads the error's class and kind, never its words. */
export function askError(error: unknown, stage: string | undefined, limitSeconds: number | undefined, label: string): AskError {
  const first = (error as Error).message.split('\n')[0] ?? ''
  const at = stage === undefined ? {} : { stage }
  // The Site's own error in place of the answer keeps its one wording, whatever the Account.
  if (error instanceof ProviderError && error.siteError) return { code: 'site_error', kind: error.kind, message: error.message, ...at }
  // Playwright's own class says it ran out of time.
  const timedOut = error instanceof errors.TimeoutError || error instanceof TimedOut
  const ranOut = timedOut || (error instanceof ProviderError && (error.kind === 'timeout' || error.kind === 'provider_stalled'))
  if (ranOut) {
    const after = limitSeconds === undefined ? '' : ` after ${limitSeconds} s`
    const code = stage === 'launch' ? 'browser_failed' : 'timeout'
    return {
      code,
      ...(error instanceof ProviderError ? { kind: error.kind } : {}),
      message: `${label}: the ${stage ?? 'request'} stage timed out${after}${timedOut ? '' : `: ${first}`}`,
      ...at,
    }
  }
  if (error instanceof ProviderError) {
    const code = error.attach ? 'attach_failed' : (CODE_OF_KIND[error.kind] ?? 'failed')
    return { code, kind: error.kind, message: `${label}: ${error.message}${code === 'signed_out' ? '; sign in again (system workers login)' : ''}`, ...at }
  }
  if (error instanceof Failure) return { code: (error.code as AskErrorCode | undefined) ?? 'failed', message: `${label}: ${error.message}`, ...at }
  return { code: stage === 'launch' ? 'browser_failed' : 'failed', message: `${label}: ${first}`, ...at }
}

/** Ask the Site once. The tab is the request's own and is closed before the response is returned, whatever the outcome. */
export async function ask(deps: AskDeps, request: AskRequest, options: AskOptions = {}): Promise<AskResponse> {
  const { site, web, session } = deps
  const { map } = site
  const label = deps.label ?? site.id
  const signal = options.signal ?? new AbortController().signal
  const note = options.note ?? (() => {})
  const evidence = options.evidence ?? createEvidence(undefined, { uiMap: { revision: map.uiRevision, hash: map.hash } })
  const effort = request.reasoning?.effort
  const response: AskResponse = {
    object: 'response',
    id: options.id ?? `resp_${randomUUID()}`,
    created_at: Math.floor(Date.now() / 1000),
    status: 'failed',
    site: site.id,
    model: null,
    reasoning: { effort: effort ?? null, level: null },
    error: null,
    output: [],
    output_text: '',
    blocks: [],
    url: null,
  }
  /** The limit each stage runs under, in seconds; none for the stages that have no clock of their own. */
  const limitOf = (name: string): number | undefined =>
    ({
      launch: launchTimeoutMs(web) / 1000,
      open: navigationMs(web) / 1000,
      auth: web.timeouts.load,
      mode: web.timeouts.mode,
      wait: web.timeouts.answer,
      read: web.timeouts.answer,
    })[name]
  let failedStage: string | undefined
  /** One stage: on disk before it runs, so a stage that never returns still leaves its record; the first to fail is the one the response names. */
  const staged = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    note(`${name} stage`)
    evidence.begin(name)
    await evidence.settled()
    try {
      const result = await run()
      evidence.end(name)
      return result
    } catch (error) {
      failedStage ??= name
      evidence.end(name, (error as Error).message.split('\n')[0] ?? 'failed')
      throw error
    }
  }
  let tab: Tab | undefined
  let closing: Promise<void> | undefined
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      if (!tab) return
      evidence.begin('close')
      evidence.end('close', await tab.release())
    })())
  // A cancel closes the tab at once: whatever the page was doing ends with it.
  const onAbort = () => void close()
  try {
    if (request.site !== undefined && request.site !== site.id)
      throw new Failure(`the request names the Site ${request.site}, and this Account is on ${site.id}`, 'invalid_request')
    if (effort !== undefined && !EFFORTS.includes(effort))
      throw new Failure(`reasoning.effort is ${String(effort)}; it is one of ${EFFORTS.join(', ')}`, 'invalid_request')
    const bytes = Buffer.byteLength((request.instructions ?? '') + request.input)
    if (bytes > map.settings.maxPromptBytes)
      throw new Failure(`the prompt is ${bytes} bytes; a chat of this Site takes at most ${map.settings.maxPromptBytes}`, 'invalid_request')
    signal.throwIfAborted()
    tab = await staged('launch', () => session.tab(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    signal.throwIfAborted()
    const { page } = tab
    page.setDefaultNavigationTimeout(navigationMs(web))
    const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => undefined)
    evidence.set({ ...(viewport ? { viewport } : {}), pages: tab.facts(), sharedBrowser: tab.shared })
    tab.check()
    const answer = await genericTurn({
      page,
      map,
      web,
      prompt: request.instructions === undefined ? { header: request.input } : { header: request.instructions, body: request.input },
      model: request.model,
      tier: effort && TIER[effort],
      temporary: request.store === undefined ? web.temporaryChat : !request.store,
      signal,
      note,
      evidence,
      staged,
      compose: (run) => tab!.compose(signal, run),
    })
    tab.check()
    evidence.set({ waitEnded: 'done' })
    note(`answer of ${answer.text.length} characters, ${answer.links.length} link(s)`)
    response.status = 'completed'
    response.output_text = answer.text
    response.blocks = answer.blocks
    response.output = [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: answer.text, annotations: answer.links.map((url) => ({ type: 'url_citation', url })) }],
      },
    ]
  } catch (error) {
    if (signal.aborted) response.status = 'cancelled'
    else {
      // The browser ending under the tab (a crash, another tab's forced close) is the cause, whatever the page's call said;
      // if the browser lives and the tab's own page is closed, the session is broken, whatever the pending call threw.
      let cause = error
      try {
        tab?.check()
        if (tab?.page.isClosed() && !(cause instanceof ProviderError && cause.kind === 'session_broken')) {
          cause = new ProviderError('session_broken', 'the page was closed')
        }
      } catch (ended) {
        cause = ended
      }
      response.error = askError(cause, failedStage, failedStage === undefined ? undefined : limitOf(failedStage), label)
      if (cause instanceof ProviderError) evidence.set({ failedKind: cause.kind })
      if (cause instanceof ProviderError && cause.siteError) evidence.set({ siteError: true, waitEnded: 'site error' })
      if (response.error.code === 'timeout' && failedStage === 'wait') evidence.set({ waitEnded: 'timeout' })
      note(`failed: ${response.error.message}`)
      if (tab && options.onFailure) await options.onFailure(tab.page).catch(() => undefined)
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (tab) {
      response.url = tab.page.url() || null
      evidence.set({ pages: tab.facts() })
    }
    response.model = evidence.data.modelSelected ?? evidence.data.model ?? null
    response.reasoning.level = evidence.data.power ?? null
    await close()
    await evidence.settled()
  }
  return response
}
