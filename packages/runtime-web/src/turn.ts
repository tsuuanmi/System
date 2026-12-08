/**
 * One turn on a Site through the generic Procedures bound to its UI map: the stages open, auth, mode, observe, model,
 * power, insert, attach, send, wait, read. Nothing here knows a selector or a Site's name: the map is the Procedures'. The
 * pre-send checks (`requireSignedIn`, `enterChat`) are also what the login and the recheck run, so there is one page logic.
 */
import type { Page } from 'patchright-core'
import { bindsPower, Procedures, ProviderError, type PowerTier, type ProviderErrorKind, type Result, type UiMap } from './driver/index.ts'
import { clockMs, procedureMap, type WebConfig } from './config.ts'
import type { Evidence } from './evidence.ts'
import { Failure } from './failure.ts'

/** The Procedures of `map` on `page`, on the clocks of the Account. */
export function proceduresOf(page: Page, web: WebConfig, map: UiMap, onDrift?: (line: string) => void): Procedures {
  return new Procedures(page, procedureMap(web, map), {
    origin: new URL(web.url).origin,
    readyMs: clockMs(web, 'load'),
    ...(onDrift ? { engine: { onDrift: (event) => onDrift(`ui drift: ${event.kind} of ${event.element}`) } } : {}),
  })
}

/** The value of a Procedure that went well; else the failure of its stage, in the kind its result names (`kind`, else the stage's own). */
function needOf<T>(map: UiMap, result: Result<T>, kind: ProviderErrorKind): T {
  if (result.status === 'ok') return result.value as T
  const named = result.evidence.error
  throw new ProviderError(
    typeof named === 'string' ? (named as ProviderErrorKind) : kind,
    `${map.provider}: ${result.reason ?? result.status}`,
    result.evidence.attach === true ? { attach: true } : undefined,
  )
}

/** What a sign-in check that did not pass says, as the error of its kind. */
function authFailure(map: UiMap, auth: Result): ProviderError {
  switch (auth.evidence.auth) {
    case 'signed-out':
      return new ProviderError('reauth_required', `${map.provider}: signed out`)
    case 'challenge':
      return new ProviderError('challenge', `${map.provider}: the site shows a challenge; pass it by hand in the login profile (system workers login) and Save`)
    case 'error-page':
      return new ProviderError('overloaded', `${map.provider}: the site's own error page shows in place of the app`)
    case 'unknown':
      return new ProviderError(
        'ui_drift',
        `${map.provider}: the page showed neither the composer nor a sign-in page in time (outlined as a ui.drift of ${map.composer.input})`,
      )
    default:
      try {
        needOf(map, auth, 'ui_drift')
      } catch (error) {
        return error as ProviderError
      }
      return new ProviderError('ui_drift', `${map.provider}: ${auth.reason ?? auth.status}`)
  }
}

/**
 * A signed-in app on the page, or the error that says what shows instead. The Site's own error page in place of the
 * app is loaded once more first (nothing is typed yet); a second one fails as transient.
 */
export async function requireSignedIn(procedures: Procedures, page: Page, map: UiMap): Promise<void> {
  let auth = await procedures.checkAuth()
  if (auth.status === 'failed' && auth.evidence.auth === 'error-page') {
    await page.reload({ waitUntil: 'domcontentloaded' })
    auth = await procedures.checkAuth()
  }
  if (auth.status === 'ok') return
  if (auth.evidence.auth === 'unknown') await procedures.engine.drift(map.composer.input).catch(() => undefined)
  throw authFailure(map, auth)
}

/**
 * A new chat in the Site's required mode, and in a temporary chat when asked: the mode is selected on the home page
 * before the temporary chat is entered, and verified again in it. A mode that cannot be verified because the session
 * ended or a challenge appeared meanwhile is named as that, so the Account's state follows it.
 */
export async function enterChat(procedures: Procedures, map: UiMap, temporary: boolean): Promise<void> {
  const verified = async (result: Result): Promise<void> => {
    if (result.status === 'ok') return
    const shows = async (state: string): Promise<boolean> => !!map.states[state] && (await procedures.engine.state(state).catch(() => false))
    if (await shows(map.auth.challenge))
      throw new ProviderError('challenge', `${map.provider}: the site shows a challenge while the mode is verified; nothing was sent`)
    if (await shows(map.auth.signedOut)) throw new ProviderError('reauth_required', `${map.provider}: signed out while the mode was verified`)
    needOf(map, result, 'ui_drift')
  }
  needOf(map, await procedures.openChat(), 'ui_drift')
  await verified(await procedures.ensureMode())
  if (temporary) {
    needOf(map, await procedures.openChat({ temporary: 'required' }), 'ui_drift')
    await verified(await procedures.ensureMode())
  }
}

/** What the page shows, in the words the operator reads when it is not a chat. Nothing is typed or clicked. */
export async function authState(procedures: Procedures, map: UiMap): Promise<{ signedIn: boolean; detail: string }> {
  const auth = await procedures.checkAuth()
  if (auth.status === 'ok') return { signedIn: true, detail: 'signed in' }
  if (auth.evidence.auth === 'signed-out') return { signedIn: false, detail: 'the page shows a sign-in wall; sign in again (system workers login)' }
  if (auth.evidence.auth === 'unknown') return { signedIn: false, detail: 'unknown page state: neither a chat box nor a sign-in wall' }
  return { signedIn: false, detail: authFailure(map, auth).message }
}

/** The reason of a site's own error in place of an answer, retryable by the caller and never by this Runtime (WW6a). */
const SITE_ERROR_ANSWER = 'site error: the answer did not load (retryable)'
/** What `genericTurn` needs of the attempt: its page, its evidence and the stage runner that records into it. */
export interface TurnPort {
  page: Page
  map: UiMap
  web: WebConfig
  /** What is typed in the composer, and what is pasted after it in the same message, if anything. */
  prompt: { header: string; body?: string }
  /** The model to select, by the name the Site's menu shows; none keeps the one selected. */
  model: string | undefined
  /** The tier asked; none gets the middle Power level. */
  tier: PowerTier | undefined
  /** Ask in a temporary chat. */
  temporary: boolean
  signal: AbortSignal
  note: (line: string) => void
  evidence: Evidence
  /** Runs one stage of the evidence record (the stage the request names when it fails). */
  staged: <T>(name: string, run: () => Promise<T>) => Promise<T>
  /** Runs the composing (the mode to the sent prompt) when no other tab of the Account is composing. */
  compose: <T>(run: () => Promise<T>) => Promise<T>
}

/**
 * One turn through the generic Procedures, in the stages: open, auth, mode (a temporary chat when asked, the required
 * mode verified), observe (the model and Power shown, before anything is selected), model (the one asked, selected and
 * verified), power (the tier's level selected and verified, the menu closed), insert, attach (the body, when the prompt
 * has two parts), send, wait, read. The stages from mode to send run under the Account's compose lock; opening the
 * page, the sign-in check, the wait and the read run beside the Account's other tabs. A Procedure that does not return
 * `ok` becomes the failure its stage names; a send of `unknown` is never sent again. The Procedures never press Copy:
 * the answer's rendered text is the text, its code blocks carry their labels and its links their targets.
 */
export async function genericTurn(port: TurnPort): Promise<{ text: string; blocks: Array<{ label: string; code: string }>; links: string[] }> {
  const { page, web, map, prompt, tier, evidence, staged } = port
  const need = <T>(result: Result<T>, kind: ProviderErrorKind): T => needOf(map, result, kind)
  /** The site's own error in place of an answer: sent, never resent. Any other failure of the wait or the read is the stage's. */
  const answered = <T>(result: Result<T>, kind: ProviderErrorKind): T => {
    if (result.evidence.kind === 'site-error') throw new ProviderError('overloaded', SITE_ERROR_ANSWER, { siteError: true })
    if (result.evidence.kind === 'challenge') throw new ProviderError('challenge', `${map.provider}: ${result.reason}`)
    return need(result, result.status === 'unknown' ? 'timeout' : kind)
  }
  await staged('open', () => page.goto(web.url, { waitUntil: 'domcontentloaded' }))
  const procedures = proceduresOf(page, web, map, port.note)
  /** Nothing is left in the composer as a draft when the prompt was not sent. */
  const unsent = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      await procedures.engine.act(map.composer.clear).catch(() => undefined)
      throw error
    }
  }
  try {
    await staged('auth', () => requireSignedIn(procedures, page, map))
    const queued = Date.now()
    const baseline = await port.compose(async () => {
      evidence.set({ composeWaitMs: Date.now() - queued })
      // A page that came up without a control it needs is opened once more, as a person would, and once in a turn: nothing is typed yet.
      let reopened = false
      const reopen = async (missing: NonNullable<typeof evidence.data.reloaded>): Promise<boolean> => {
        if (reopened) return false
        reopened = true
        port.note(`the ${missing} did not open: the page is opened once more`)
        evidence.set({ reloaded: missing })
        await page.goto(web.url, { waitUntil: 'domcontentloaded' })
        await requireSignedIn(procedures, page, map)
        return true
      }
      await staged('mode', async () => {
        try {
          await enterChat(procedures, map, port.temporary)
        } catch (error) {
          if (!(error instanceof ProviderError && error.kind === 'ui_drift') || !(await reopen('chat'))) throw error
          await enterChat(procedures, map, port.temporary)
        }
      })
      // Read-only (WW8a): the model and Power as the page shows them, the menu closed again; an unreadable value is null and never fails the attempt.
      await staged('observe', async () => {
        let seen = await procedures.observeModel()
        if (seen.evidence.menu === false && (await reopen('model menu'))) {
          await enterChat(procedures, map, port.temporary)
          seen = await procedures.observeModel()
        }
        evidence.set({ model: seen.value?.model ?? null, powerBefore: seen.value?.power ?? null })
        if (seen.status !== 'ok') port.note(`model menu: ${seen.reason ?? seen.status}`)
      })
      // A model the menu does not offer stops the request before anything is typed.
      if (port.model !== undefined) {
        const wanted = port.model
        await staged('model', async () => {
          const { model } = need(await procedures.selectModel(wanted), 'ui_drift')
          if (model !== null) evidence.set({ modelSelected: model })
        })
      }
      // WW8b: the Power level of the tier asked (the middle one when none is), by position in the live menu; one that cannot be set stops the request before anything is typed.
      if (bindsPower(map) || tier) {
        await staged('power', async () => {
          const target = tier ?? 'standard'
          evidence.set({ powerTarget: target })
          const selected = await procedures.selectPower(target)
          if (typeof selected.evidence.total === 'number') evidence.set({ powerLevels: selected.evidence.total })
          const { power } = need(selected, 'ui_drift')
          if (power !== null) evidence.set({ power })
        })
      }
      await staged('insert', () => unsent(async () => need(await procedures.insertInstructions(prompt.header), 'ui_drift')))
      if (prompt.body !== undefined) {
        const body = prompt.body
        await staged('attach', () =>
          unsent(async () => {
            const attached = await procedures.attachText(body, prompt.header)
            const { outcome } = need(attached, 'ui_drift')
            evidence.set({ attach: { outcome, chips: Number(attached.evidence.chips ?? 0) } })
          }),
        )
      }
      return staged('send', async () => {
        evidence.set({ promptSendAttempted: true })
        const sent = await procedures.send()
        // It may have been sent and nothing shows it: never resent, and no answer is waited for as if it had been accepted.
        if (sent.status === 'unknown') {
          const { urlBefore, urlAfter, composerChars, requiredMode, forbiddenMode } = sent.evidence as {
            urlBefore?: string
            urlAfter?: string
            composerChars?: number | null
            requiredMode?: boolean
            forbiddenMode?: string
          }
          evidence.set({
            send: {
              ...(typeof urlBefore === 'string' ? { urlBefore } : {}),
              ...(typeof urlAfter === 'string' ? { urlAfter } : {}),
              ...(composerChars !== undefined ? { composerChars } : {}),
              ...(typeof requiredMode === 'boolean' ? { requiredMode } : {}),
              ...(typeof forbiddenMode === 'string' ? { forbiddenMode } : {}),
            },
          })
          throw new Failure('send outcome unknown: not resent', 'send_unknown')
        }
        const value = await unsent(async () => need(sent, 'ui_drift'))
        evidence.set({ promptSubmitted: true })
        return value
      })
    })
    await staged('wait', async () => answered(await procedures.waitForAnswer(baseline, { signal: port.signal }), 'ui_drift'))
    const read = await staged('read', async () => answered(await procedures.readAnswer(baseline), 'ui_drift'))
    return {
      text: read.text,
      blocks: read.blocks.map(({ label, code }) => ({ label, code })),
      links: [...new Set(read.links.map((link) => link.href))],
    }
  } finally {
    procedures.dispose()
  }
}
