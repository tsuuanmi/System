/**
 * The `web` Runtime (PROP-0005): an Account is the operator's own signed-in session on a Site. This file is the
 * Account as a Worker: one attempt builds the prompt of its step, asks the Site once (ask.ts) in a tab of the
 * Account's browser (session.ts), and fills each output slot from a labelled block of the answer. The exchange is
 * stored as a `conversation@1` whose producer is the attempt. Nothing here gets round a check: a sign-in wall, a
 * CAPTCHA or an unknown page ends the attempt with a screenshot.
 */
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { Page } from 'patchright-core'
import type { Artifacts } from '@system/artifacts/contract'
import { mediaTypeOf, minutesToMs, runAttempt, type TurnContext } from '@system/attempt'
import { addConversation, CLOCKS, requestedTier, TIERS, tierCapability, type WorkerPort } from '@system/work/contract'
import type { FailureFields, WorkerRequest, WorkerResult } from '@system/work'
import { ask, effortOf, type AskError } from './ask.ts'
import { clockMs, launchTimeoutMs, within, type WebConfig } from './config.ts'
import { bindsModel, bindsPower, pageDiagnostics, type PageDiagnostics, type PowerTier, type UiMap } from './driver/index.ts'
import { createEvidence, type Evidence } from './evidence.ts'
import { unavailableWorker, type AccountHealth } from './health.ts'
import { holderText } from './launch.ts'
import { fillOutputs } from './outputs.ts'
import { webPrompt } from './prompt.ts'
import { sessionOf, type BrowserSession } from './session.ts'
import type { Site } from './sites.ts'

/**
 * The tier capabilities an account offers beyond its entry's (WW8b): all three when its map binds a Power control. On a Site with no
 * such control the model is the level: the tiers the account's `models` names, when the map binds the model menu; none otherwise.
 */
export function offeredTiers(map: UiMap, models: Partial<Record<PowerTier, string>> = {}): string[] {
  if (bindsPower(map)) return TIERS.map(tierCapability)
  return bindsModel(map) ? TIERS.filter((tier) => models[tier] !== undefined).map(tierCapability) : []
}

/** One `web` account as the web Runtime runs it: `command` is the path of Chrome. */
export interface WebAccount {
  ref: string
  capabilities: string[]
  command: string
  /** Chrome's `--version`, asked when first needed. */
  version: () => Promise<string>
  /** Wall-clock limit of one attempt, in minutes (fractions allowed). */
  attemptTimeoutMinutes?: number
  /** How many attempts of this account run at once (the Host's slots): each is a tab of the Account's one Chrome. */
  maxConcurrentAttempts?: number
  /** The Site the Account is signed in to: its UI map is what the Procedures run on. */
  site: Site
  web: WebConfig
  /** The model to select for a step of each tier (none asked: `standard`'s), by the name the Site's menu shows; a tier without one keeps the model the Site has selected. */
  models?: Partial<Record<PowerTier, string>>
  /** The DSH subprocess service: the browser's private display (Xvfb) is spawned, and ended, through it. */
  subprocess: SubprocessRuntime
  /** The Account's browser; absent, the one of its profile in this process. */
  session?: BrowserSession
  /** The Account's circuit breaker (WW6d): fed by every attempt's outcome, and what keeps the Worker out of routing while the Account is not ready. */
  health?: AccountHealth
  /** Where a failed write of the attempt's evidence is noted: the Host's log. */
  log?: (line: string) => void
}

/** What a failed request says to routing: a usage limit is `quota`, a sign-in wall or a challenge `signed-out`, a text the Site did not take `attach`; a prompt or answer the Site did not show or a `network` error is `site`, a Site or UI map out of step with System's adapter or an unexpected exception is `process`, `session_broken` is `adapter` (ADR-0031); `aborted` stays a cancel, never a failure. */
export function failureOf(error: AskError): FailureFields | undefined {
  if (error.code === 'attach_failed') return { kind: 'attach' }
  if (error.code === 'rate_limited') return { kind: 'quota', cause: 'quota_exhausted' }
  if (error.code === 'signed_out') return { kind: 'signed-out', cause: 'reauth_required' }
  if (error.code === 'challenge') return { kind: 'signed-out', cause: 'challenge' }
  if (error.code === 'send_unknown' || error.code === 'site_error') return { kind: 'site', cause: error.code }
  if (error.code === 'browser_failed' || (error.code === 'timeout' && error.stage === 'launch')) return { kind: 'adapter', cause: error.code }
  if (error.code === 'timeout') return { kind: 'site', cause: error.code }
  if (error.code === 'ui_drift' || error.code === 'invalid_request') return { kind: 'process', cause: error.code }
  if (error.kind === 'session_broken') return { kind: 'adapter', cause: 'session_broken' }
  if (error.kind === 'network') return { kind: 'site', cause: 'network' }
  if (error.kind === 'aborted') return undefined
  if (error.kind === undefined) return { kind: 'process', cause: 'exception' }
  return undefined
}

/**
 * The account as a `WorkerPort`; the Host's slots limit how many attempts run at once. A browser attempt has no pid
 * file: Chrome's own profile lock names the process that may still hold the Account. While the Account is not ready,
 * or a sign-in holds its browser, the Worker offers no capability.
 */
export function webWorker(account: WebAccount, artifacts: Artifacts, attemptsDir: string): WorkerPort {
  const session = account.session ?? sessionOf({ web: account.web, subprocess: account.subprocess })
  const lockReason = () => {
    const holder = session.foreignHolder()
    return holder && holder.host !== hostname() ? `held by ${holderText(account.web.profileDir, holder)}` : undefined
  }
  const unavailable = () => account.health?.unavailable() ?? session.busy() ?? lockReason()
  return unavailableWorker(
    {
      ref: account.ref,
      capabilities: account.capabilities,
      provider: account.site.map.site?.provider,
      maxConcurrentAttempts: account.maxConcurrentAttempts,
      status() {
        const reason = unavailable()
        return { runtime: 'web', available: !reason, reason: reason ?? 'registered', capabilities: [...account.capabilities], command: account.command }
      },
      version: account.version,
      run: (request) => webAttempt({ ...account, session }, artifacts, attemptsDir, request),
      // A lost attempt's browser is gone once no Chrome but this process's own holds the profile.
      gone: async () => session.foreignHolder() === undefined,
    },
    unavailable,
  )
}

async function webAttempt(
  account: WebAccount & { session: BrowserSession },
  artifacts: Artifacts,
  attemptsDir: string,
  request: WorkerRequest,
): Promise<WorkerResult> {
  const { web, site, session } = account
  const { map } = site
  const startedAt = Date.now()
  const executor: NonNullable<WorkerResult['executor']> = {
    ref: account.ref,
    account: account.ref.split('/').slice(1).join('/') || account.ref,
    command: account.command,
    version: await account.version(),
  }
  const log: string[] = []
  const note = (line: string) => {
    log.push(`${new Date().toISOString()} ${line}`)
  }
  const producer = { type: 'worker' as const, ref: account.ref }
  const partial: Record<string, string> = {}
  let evidence!: Evidence
  let put!: TurnContext['put']
  // What the attempt says about the Account (WW6d). A cancel or the time limit says nothing; a failure of the Host's does not count.
  const recordHealth = (result: Omit<WorkerResult, 'executor' | 'log'>) => {
    if (!account.health) return
    if (result.status === 'succeeded') return account.health.success(startedAt)
    if (result.status !== 'failed') return
    const data = evidence.data
    account.health.failure(
      { failedStage: data.failedStage, kind: data.failedKind, reachedSite: data.stages.some((s) => s.stage === 'open' || s.stage === 'auth') },
      startedAt,
    )
  }
  /** The page of a failed request, before its tab closes: a screenshot and the structure of what it shows. */
  const capture = async (page: Page): Promise<void> => {
    const shot = await screenshotOf(page, clockMs(web, 'screenshot'))
    if (shot) partial.screenshot = await put(shot, 'image/png')
    const found = await within(clockMs(web, 'diagnostics'), pageDiagnostics(page, map)).catch((e: Error) => {
      evidence.set({ diagnosticsError: e.message.split('\n')[0] ?? 'failed' })
      return undefined
    })
    if (found) partial.snapshot = await put(Buffer.from(JSON.stringify(found satisfies PageDiagnostics)), 'application/json')
  }
  return runAttempt({
    artifacts,
    ref: account.ref,
    executor,
    request,
    dir: join(attemptsDir, request.attemptId.replace(/[^a-z0-9-]/gi, '_')),
    timeoutMs: minutesToMs(account.attemptTimeoutMinutes),
    cancelReason: 'cancelled; its tab was closed',
    outputNoun: 'block',
    files: false,
    inputs: Object.values(request.inputs),
    log: () => `${log.join('\n')}\n`,
    logMediaType: 'text/plain',
    // The evidence is kept whatever the status (the controller records `partial` for it too); the tab was closed, and that recorded, by the request.
    settle: async (result) => {
      note(`evidence ${evidence.json()}`)
      recordHealth(result)
      await evidence.settled()
      return { evidence: await put(Buffer.from(evidence.json()), 'application/json') }
    },
    turn: async (ctx) => {
      const { ws } = ctx
      put = ctx.put
      // The evidence record exists before Chrome starts and follows each stage as it happens.
      evidence = createEvidence(
        join(ws.root, 'evidence.json'),
        {
          attempt: request.attemptId,
          account: account.ref,
          chrome: executor.version,
          uiMap: { revision: map.uiRevision, hash: map.hash },
          launchTimeoutSeconds: launchTimeoutMs(web) / 1000,
        },
        undefined,
        account.log,
      )
      const prompt = webPrompt(ws, request, map.settings.attachMinChars)
      const tier = requestedTier(request.capabilities)
      const model = account.models?.[tier ?? 'standard']
      const response = await ask(
        { site, web, session, label: account.ref },
        {
          site: site.id,
          ...(model === undefined ? {} : { model }),
          // Where the Site has no Power control, the model named for the tier is its level and there is no effort to ask for.
          ...(tier && (bindsPower(map) || model === undefined) ? { reasoning: { effort: effortOf(tier) } } : {}),
          ...(prompt.body === undefined ? { input: prompt.header } : { instructions: prompt.header, input: prompt.body }),
          store: !web.temporaryChat,
        },
        { signal: ctx.signal, id: request.attemptId, evidence, note, onFailure: capture },
      )
      // A cancel or the time limit is the lifecycle's to report; nothing of the page is kept for them.
      if (response.status === 'cancelled') return {}
      if (response.error) {
        const fields = failureOf(response.error)
        return { failure: response.error.message, partial, ...(fields ? { fields } : {}) }
      }
      const links = response.output.flatMap((item) => item.content.flatMap((part) => part.annotations.map((link) => link.url)))
      const conversation = await addConversation(
        artifacts,
        {
          prompt: { name: 'prompt.md', data: Buffer.from(prompt.text), mediaType: 'text/markdown' },
          response: { name: 'response.md', data: Buffer.from(response.output_text), mediaType: 'text/markdown' },
          attachments: links.length ? [{ name: 'links.json', data: Buffer.from(JSON.stringify(links, null, 2)), mediaType: 'application/json' }] : [],
        },
        {
          provider: map.site?.name ?? map.provider,
          url: response.url ?? web.url,
          context: [`ui-map:${map.uiRevision}`, ...(web.temporaryChat ? ['temporary-chat'] : [])],
        },
        { producer },
      )
      const kept = { conversation: conversation.id }
      const found = fillOutputs({ text: response.output_text, blocks: response.blocks }, request.outputs, map.answer.leakedTokens, {
        inOrder: map.answer.blocksInOrder === true,
      })
      if (found.ambiguous)
        return { failure: `${account.ref}: ${found.ambiguous.blocks} rendered blocks are labelled ${found.ambiguous.slot} (ambiguous)`, partial: kept }
      evidence.set({
        filled: found.filled,
        blocks: response.blocks.length,
        outsideChars: found.outside,
        ...(Object.keys(found.stripped).length ? { stripped: found.stripped } : {}),
      })
      const outputs: Record<string, string> = {}
      for (const [slot, content] of Object.entries(found.contents)) outputs[slot] = await put(Buffer.from(content), mediaTypeOf(Buffer.from(content)))
      const captured = { outputs: { ...outputs, ...kept }, missing: found.missing, empty: found.empty }
      // An output closed early (a fence of its own inside it) leaves the rest of the answer outside the blocks: never accepted.
      if (!found.missing.length && found.outside > web.maxOutsideChars) {
        return {
          captured,
          partial: kept,
          failure: `${account.ref}: the answer continues outside its output blocks (${found.outside} characters): an output may be cut short`,
        }
      }
      return { captured, partial: kept }
    },
  })
}

/** The failure evidence's screenshot: Chrome sometimes answers "Unable to capture screenshot" right after a failure (a page not yet painted), so it is tried again after a pause. */
async function screenshotOf(page: Page, timeout: number): Promise<Buffer | undefined> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const shot = await page.screenshot({ timeout }).catch(() => undefined)
    if (shot) return shot
    await new Promise<void>((resolve) => setTimeout(resolve, CLOCKS.failureShotRetryMs))
  }
  return undefined
}
