/**
 * The recheck of an Account that is not ready (WW6d): `system workers recheck <ref>`. It takes a tab of the Account's browser (session.ts) and runs what an attempt runs before it sends: the sign-in check, the required mode and, when the Account asks for it,
 * the temporary chat. Nothing is typed and nothing is sent. The Account moves to `ready` only when they pass; it is the only way
 * out of `needs-sign-in` and `challenged`. What fails because of the Host (Chrome did not start, the profile is held) changes nothing.
 */
import { navigationMs, type WebConfig } from './config.ts'
import { ProviderError, type UiMap } from './driver/index.ts'
import type { AccountHealth, HealthState } from './health.ts'
import type { BrowserSession, Tab } from './session.ts'
import { enterChat, proceduresOf, requireSignedIn } from './turn.ts'

export interface RecheckReport {
  ready: boolean
  /** The Account's state after the check. */
  state: HealthState
  detail: string
}

export async function recheck(session: BrowserSession, web: WebConfig, map: UiMap, health: AccountHealth): Promise<RecheckReport> {
  const report = (ready: boolean, detail: string): RecheckReport => ({ ready, state: health.record.state, detail })
  let tab: Tab | undefined
  let reachedSite = false
  try {
    tab = await session.tab()
    const { page } = tab
    page.setDefaultNavigationTimeout(navigationMs(web))
    const procedures = proceduresOf(page, web, map)
    // What an attempt does before it types: the site's home, the sign-in state, the required mode, and the temporary chat when asked.
    reachedSite = true
    try {
      await page.goto(web.url, { waitUntil: 'domcontentloaded' })
      await requireSignedIn(procedures, page, map)
      await tab.compose(undefined, () => enterChat(procedures, map, web.temporaryChat))
    } finally {
      procedures.dispose()
    }
    health.recheckPassed()
    return report(
      true,
      'the Account is signed in' + (map.modes ? ', in the required mode' : '') + (web.temporaryChat ? ', in a temporary chat' : '') + '; nothing was sent',
    )
  } catch (error) {
    const reason = (error as Error).message.split('\n')[0] ?? 'failed'
    const kind = error instanceof ProviderError ? error.kind : undefined
    // A refusal to open the page at all is the Host's; what the page showed moves the state as an attempt's failure does.
    // A streak of drift failures still counting up is not a change of the Account; a renewed cooldown is.
    const standing = ({ driftConsecutive: _drift, ...rest }: Readonly<typeof health.record>) => JSON.stringify(rest)
    const before = standing(health.record)
    if (reachedSite) health.failure({ kind, reachedSite })
    return report(false, reason + (reachedSite && standing(health.record) === before ? ' (the state is unchanged)' : ''))
  } finally {
    await tab?.release()
  }
}
