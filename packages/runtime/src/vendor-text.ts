/**
 * THE VENDOR-TEXT EXCEPTION. Where the Claude Code CLI offers no machine-readable error (a code, an HTTP status, a typed
 * event) its message is read here, and nowhere else; a reword by the vendor is fixed in this one file. The result is a
 * phrase for the Attempt's reason and, for a quota or a sign-out, the `unavailable` of the `WorkerResult`.
 */

/** The messages that mean the login is out of quota or credits, or rate limited. */
const QUOTA_LIMITED =
  /rate.?limit|too many requests|\b429\b|usage limit|out of credits|quota exceeded|hit your (?:[\w-]+ )?limit|RESOURCE_EXHAUSTED|exhausted your capacity/i

/** What Claude Code prints when it is signed out: "Invalid API key · Please run /login", "OAuth token has expired". */
const SIGNED_OUT =
  /authentication (?:failed|required)|not (?:logged|signed) in|please run \/login|invalid api key|oauth token (?:has )?expired|authentication_error|\b401 unauthori[sz]ed|log out and sign in again|refresh token (?:was|has been) (?:already used|revoked|expired)/i

/** The sandbox lacked the toolchain the repository asks for (printed by the CLI's own shell, so only its words say so). */
const TOOLCHAIN =
  /(?:corepack\/pnpm|node \d+).*not accessible inside the sandbox|only (?:\/usr\/bin\/)?node v?10\.\d+|sandbox has only node 10\.\d+|\bbwrap\b.*(?:not found|no such file|failed)|(?:not found|no such file).*\bbwrap\b/i

/** The CLI refused the model name it was given. */
const ADAPTER = /invalid model selection/i

export type VendorFailure = 'quota' | 'signed-out' | 'toolchain' | 'adapter'

/** The kind of failure a CLI message states, or undefined when it names none of them. */
export function vendorFailure(text: string | undefined): VendorFailure | undefined {
  const message = text ?? ''
  if (QUOTA_LIMITED.test(message)) return 'quota'
  if (SIGNED_OUT.test(message)) return 'signed-out'
  if (TOOLCHAIN.test(message)) return 'toolchain'
  if (ADAPTER.test(message)) return 'adapter'
  return undefined
}

/** What a caller can act on for each kind, put before the CLI's own words in a reason. */
export const VENDOR_PHRASE: Record<VendorFailure, string> = {
  quota: 'Claude Code is out of quota or rate limited',
  'signed-out': 'Claude Code is signed out (run `claude` and log in)',
  toolchain: 'the sandbox lacks a toolchain the repository needs',
  adapter: 'Claude Code refused the model name',
}
