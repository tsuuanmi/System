/**
 * An Account's settings and clocks (PROP-0005): its Chrome profile, the page it opens and how long each stage may take.
 * Every clock is a number of seconds with a generous default; the UI map's `settings` hold the Site's own.
 */
import { fileSettings, homeUrl, type UiMap } from './driver/index.ts'

export interface WebConfig {
  /** The Chrome user-data directory: the signed-in session. Owner-only; never shared. */
  profileDir: string
  /** Open each attempt in a temporary chat: no memory, no history. */
  temporaryChat: boolean
  /** The site; the driver works from its origin. */
  url: string
  /** The Chrome to run; unset, chrome.ts chooses (CHROME_PATH, a recent system Chrome, else the managed build). */
  executablePath?: string
  /** Where the managed Chrome is installed. */
  managedDir?: string
  /** Seconds the Account's Chrome stays up with no tab open before it is ended; absent or 0, it ends with its last tab. */
  keepChromeSeconds?: number
  /**
   * Seconds. Defaults are generous (`TIMEOUT_DEFAULTS`); a wait that sees progress is not cut while it continues, so
   * `load`, `answer` and `mode` are how long NOTHING may move, and `backstop` and `loadBackstop` are the wide limits of the whole wait.
   * `launch` bounds Chrome's start and a tab opening in it (it measures the host's load, not a page) and `launchGrace` is the margin after it for a launch that
   * neither returns nor fails; `load`: the page showing nothing of the app; `loadBackstop`: a page still loading, and a navigation;
   * `mode`: the Chat/Work switch (unset: the UI map's own setting); `attach`: a pasted body settling (unset: the map's);
   * `answer`: no new text, running marker or turn; `backstop`: the whole wait for an answer; `stable`: how long the answer's text must stay
   * unchanged once it can be complete; `screenshot` and `diagnostics`: the failure evidence; `login`: a manual sign-in's wait;
   * `remote`: a remote sign-in session's life; `sendAck`: a sent prompt showing as a new turn (unset: the map's); `close`: a tab closing,
   * and Chrome exiting once it is closed, before it is killed.
   */
  timeouts: { load: number; answer: number; stable: number } & Partial<
    Record<
      'launch' | 'launchGrace' | 'close' | 'mode' | 'attach' | 'backstop' | 'loadBackstop' | 'screenshot' | 'diagnostics' | 'login' | 'remote' | 'sendAck',
      number
    >
  >
  /**
   * How many characters (whitespace ignored) the answer may hold outside its output blocks before the attempt fails: more
   * means an output may have been cut short (WW5c).
   */
  maxOutsideChars: number
}

/** The clocks of an account that sets none, in seconds: generous, because a wait that sees progress is not cut while it continues. */
export const TIMEOUT_DEFAULTS = {
  load: 120,
  answer: 1800,
  stable: 3,
  launch: 120,
  launchGrace: 10,
  close: 30,
  backstop: 6 * 3600,
  loadBackstop: 1800,
  screenshot: 30,
  diagnostics: 30,
  login: 1800,
  remote: 3600,
} as const

type Clock = keyof typeof TIMEOUT_DEFAULTS
/** Every clock an Account may set: the ones with a default here, and the three whose default is the UI map's own setting. */
export const CLOCKS: readonly string[] = [...Object.keys(TIMEOUT_DEFAULTS), 'mode', 'attach', 'sendAck']
/** An account's clock in milliseconds: its own, else the default. */
export const clockMs = (web: Pick<WebConfig, 'timeouts'>, name: Clock): number => (web.timeouts[name] ?? TIMEOUT_DEFAULTS[name]) * 1000

export const launchTimeoutMs = (web: Pick<WebConfig, 'timeouts'>): number => clockMs(web, 'launch')

/** A page navigation's limit: the wide backstop of a page that is still loading, not the idle `load` clock. */
export const navigationMs = (web: Pick<WebConfig, 'timeouts'>): number => clockMs(web, 'loadBackstop')

/** What a launch of Chrome, and the session that owns it, read of an Account's settings. */
export type LaunchConfig = Pick<WebConfig, 'profileDir' | 'executablePath' | 'managedDir' | 'timeouts' | 'keepChromeSeconds'>

/** The settings of an Account that sets none: the Site's home (its map's `site`), a temporary chat when the Site has one. */
export function webDefaults(profileDir: string, map: UiMap): WebConfig {
  return { profileDir, temporaryChat: !!map.site?.temporaryChat, url: homeUrl(map), timeouts: { ...TIMEOUT_DEFAULTS, ...mapClocks(map) }, maxOutsideChars: 200 }
}

/**
 * The clocks the UI map's file sets itself (milliseconds there, seconds here): the Account's own win over these, these over `TIMEOUT_DEFAULTS`.
 * A setting the file leaves out is the driver's default, not the Site's word; a 0 is not a clock (an Account's 0 is refused).
 */
function mapClocks(map: UiMap): Partial<Record<'stable' | 'answer' | 'backstop' | 'loadBackstop', number>> {
  const set = fileSettings(map)
  const clocks: Partial<Record<'stable' | 'answer' | 'backstop' | 'loadBackstop', number>> = {}
  for (const [setting, clock] of [
    ['answerStableMs', 'stable'],
    ['answerTimeoutMs', 'answer'],
    ['answerBackstopMs', 'backstop'],
    ['loadBackstopMs', 'loadBackstop'],
  ] as const) {
    const ms = map.settings[setting]
    if (set.includes(setting) && ms > 0) clocks[clock] = ms / 1000
  }
  return clocks
}

/**
 * The Site's map on the clocks of this account, for the Procedures, as the
 * map's `settings` (the mode switch, the attachment, the answer's text holding still and its deadline).
 */
export function procedureMap(web: WebConfig, map: UiMap): UiMap {
  return {
    ...map,
    settings: {
      ...map.settings,
      ...(web.timeouts.mode ? { modeReadyMs: web.timeouts.mode * 1000 } : {}),
      ...(web.timeouts.attach ? { attachWaitMs: web.timeouts.attach * 1000 } : {}),
      ...(web.timeouts.sendAck ? { sendAckMs: web.timeouts.sendAck * 1000 } : {}),
      answerStableMs: web.timeouts.stable * 1000,
      answerTimeoutMs: clockMs(web, 'answer'),
      answerBackstopMs: clockMs(web, 'backstop'),
      loadBackstopMs: navigationMs(web),
    },
  }
}

/** What `within` rejects with when its time ran out. */
export class TimedOut extends Error {
  constructor() {
    super('timed out')
  }
}

/** `run`, or an error after `ms`; the timer never outlives the call. */
export async function within<T>(ms: number, run: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimedOut()), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
