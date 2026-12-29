/**
 * THE VENDOR-TEXT EXCEPTION. Where a vendor CLI (Claude Code, Codex) offers no machine-readable error (a code, an HTTP status, a typed
 * event) its message is read here, and nowhere else; a reword by the vendor is fixed in this one file. The result is a
 * phrase for the Attempt's reason and, for a quota, a sign-out, an overload or a text too long, the `unavailable` of the `WorkerResult`.
 */

/**
 * The messages that mean the login is out of quota or credits, or rate limited. Claude Code's are listed at
 * https://code.claude.com/docs/en/errors; its spend limits are matched whole, so a Task that only names one does not count.
 */
const QUOTA_LIMITED =
  /rate.?limit|too many requests|\b429\b|usage limit|out of credits|quota exceeded|hit your (?:[\w-]+ )?limit|RESOURCE_EXHAUSTED|exhausted your capacity|you['’]ve hit your (?:(?:(?:org|channel)['’]s )?monthly spend limit|individual spend limit|team['’]s shared budget)|credit balance (?:is )?too low|usage credits ran out|out of usage credits|(?:^|API Error: )spend limit reached|request exceeds your group['’]s budget|usage is paused for your organization/i

/**
 * What Claude Code prints when its login cannot be used: signed out, revoked or expired, or an account or organization that
 * is refused ("Invalid API key · Please run /login", "Failed to authenticate: OAuth token revoked").
 */
const SIGNED_OUT =
  /authentication (?:failed|required)|not (?:logged|signed) in|please run \/login|invalid api key|oauth (?:access )?token (?:has )?(?:expired|revoked)|oauth session expired and could not be refreshed|this login reached its time limit|claude\.ai login expired|profile login expired|login expired · (?:run \/login to )?sign in again|your account does not have access to claude|your account is on hold|belongs to a disabled organization|this organization has been disabled|your organization has disabled (?:api key authentication|claude subscription access)|could not resolve authentication method|authentication_error|\b401 unauthori[sz]ed|log out and sign in again|refresh token (?:was|has been) (?:already used|revoked|expired)/i

/**
 * A line that says the account or its organization itself is blocked, not a case ("when your account is disabled") or a feature. Before
 * it stand only words of the CLI's own, as in "API Error: 403", and the JSON after them: any other can name another service.
 */
const BLOCKED = (() => {
  const [words, one, named] = [
    '(?:disabled|deactivated|suspended|banned)',
    '(?:account|organi[sz]ation)',
    '(?:(?:your|this|the) (?:(?:openai|chatgpt|codex|claude(?: code)?|anthropic) )?)?',
  ]
  const before =
    '(?:(?:(?:api error|failed to authenticate|please run /login|invalid api key|too many requests|unexpected status|unauthorized|forbidden|\\d{3})(?: ?[:.·])? ){1,6}(?:\\{.{0,200}?"(?:message|code)": ?")?)?'
  const said = `(?:has been|is|was) (?:(?:temporarily|permanently|currently) )?${words}\\b(?! (?:from|in|on|for(?! (?:violat|abus)))\\b)|${words}(?=$|[.:,·])`
  return new RegExp(
    `^${before}(?:${named}${one}(?: org-[\\w-]{1,80}| [\\w.+-]{1,80}@[\\w.-]{1,80})? (?:${said})|we(?:['’]ve| have) (?:(?:temporarily|permanently) )?${words} (?:your|this|the) ${one}\\b|your (?:(?:anthropic|openai)_)?api[_ ]key belongs to a ${words} ${one}\\b|${one}_${words}\\b(?!"? ?[:=]))`,
    'im',
  )
})()
/** Whether `read` says it. A tag of a page, a word of an MCP server or a line that ends in a colon, anywhere in all that was `printed`, makes it none. */
export const saysBlocked = (printed: string, read = printed): boolean => BLOCKED.test(read) && !/<[!/a-z]|mcp|:\s*$/im.test(printed)

/** The sandbox lacked the toolchain the repository asks for (printed by the CLI's own shell, so only its words say so). */
const TOOLCHAIN =
  /(?:corepack\/pnpm|node \d+).*not accessible inside the sandbox|only (?:\/usr\/bin\/)?node v?10\.\d+|sandbox has only node 10\.\d+|\bbwrap\b.*(?:not found|no such file|failed)|(?:not found|no such file).*\bbwrap\b/i

/** The CLI refused the model name it was given. */
const ADAPTER = /invalid model selection/i

/**
 * Codex's words for a service that is overloaded, down or cut the connection: it reports no HTTP status of its own. An
 * incomplete response (a content filter, an output limit) is about the Task.
 */
const CODEX_OVERLOADED =
  /selected model is at capacity|we['’]re currently experiencing high demand|stream disconnected before completion(?!.*incomplete response returned)|(?:exceeded retry limit, last status:?|unexpected status) 5\d\d\b|^connection failed:|^request timed out$|^error while reading the server response:/is

/**
 * How the messages of Claude Code begin when the connection failed, was lost or got no whole answer, as they are in the
 * installed 2.1.354. No HTTP status comes with them; a 5xx has one, which its row reads.
 */
const CLAUDE_UNCONNECTED =
  /^(?:API Error: )?(?:Unable to connect to API\b|Connection (?:error\.|refused —|lost\b|closed before the response finished)|Request timed out(?:\.|$)|Can['’]t reach the API server|No internet route|Couldn['’]t connect through your proxy|(?:Server error|Your computer went to sleep) (?:mid-response|before a response)|The response (?:stalled|stopped arriving|stream was malformed)|Part of the response never arrived)/

/** What Claude Code prints where the text it was given is more than the model takes. */
const TOO_LONG = /\bprompt is too long\b/i

export type VendorFailure = 'quota' | 'signed-out' | 'overloaded' | 'too-long' | 'toolchain' | 'adapter'

/** The CLIs whose failures are read here. */
export type Cli = 'claude' | 'codex'

/** The kind of failure a CLI message states, or undefined when it names none of them. `cli` is left out where its words for an overload do not count. */
export function vendorFailure(text: string | undefined, cli?: Cli): VendorFailure | undefined {
  const message = text ?? ''
  if (QUOTA_LIMITED.test(message)) return 'quota'
  if (SIGNED_OUT.test(message)) return 'signed-out'
  if (cli === 'codex' && CODEX_OVERLOADED.test(message)) return 'overloaded'
  if (cli === 'claude' && CLAUDE_UNCONNECTED.test(message)) return 'overloaded'
  if (TOO_LONG.test(message)) return 'too-long'
  if (TOOLCHAIN.test(message)) return 'toolchain'
  if (ADAPTER.test(message)) return 'adapter'
  return undefined
}

/** The names of the limits in `QUOTA_LIMITED`, which an error of the question for them also uses for what it could not read. */
const LIMITS = '(?:rate.?|usage )limits?'

/** The words that say such a limit was met; a field name that goes on, as `rate_limit_reached_type`, is none. */
const LIMITS_MET = new RegExp(
  `${LIMITS}[ _-]?(?:(?:has been|have been|is|are|was|were) )?(?:reached|exceeded|hit)\\b|\\b(?:reached|exceeded|hit) (?:(?:your|the|an?|our|its|this) (?:[\\w-]+ )?)?${LIMITS}|rate.?limited\\b|rate_limit_error\\b`,
  'i',
)

/** What the error of a question for the rate limits of Codex says of the login: the limits count only as met, not as what was asked. */
export function limitsQuestionFailure(text: string): 'quota' | 'signed-out' | undefined {
  if (LIMITS_MET.test(text)) return 'quota'
  const kind = vendorFailure(text.replace(new RegExp(LIMITS, 'gi'), ' '), 'codex')
  return kind === 'quota' || kind === 'signed-out' ? kind : undefined
}

const CLI_NAME: Record<Cli, string> = { claude: 'Claude Code', codex: 'Codex' }

/** What a Coordinator can act on for each kind, put before the CLI's own words in a reason. `signIn` is the act that signs this login in again. */
export function vendorPhrase(kind: VendorFailure | 'blocked', cli: Cli, signIn: string): string {
  const name = CLI_NAME[cli]
  if (kind === 'quota') return `${name} is out of quota or rate limited`
  if (kind === 'signed-out') return `${name} is signed out (${signIn})`
  if (kind === 'blocked') return `the provider of ${name} has blocked the Account`
  if (kind === 'overloaded') return `${name} is overloaded or down`
  if (kind === 'too-long') return `the prompt is too long for ${name}`
  if (kind === 'toolchain') return 'the sandbox lacks a toolchain the repository needs'
  return `${name} refused the model name`
}
