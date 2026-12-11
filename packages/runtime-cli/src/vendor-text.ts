/**
 * THE VENDOR-TEXT EXCEPTION. Everything downstream of an adapter reads the failure fields (`@system/work`, `failure.ts`); where a
 * vendor's CLI offers no machine-readable error (a code, an HTTP status, a typed event), the adapter reads its message here and
 * turns it into those fields at the boundary, and nowhere else. The patterns are the vendors' wording, so they are listed in
 * adapters/README.md ("The vendor-text exception") and a vendor's reword is fixed in this one file.
 */
import type { FailureFields } from '@system/work'

/** The sentence Antigravity prints when the provider has locked the Account (RES-0047): "This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product." */
const LOCKED = /disabled in this account for violation of terms of service/i

/** The messages that mean an Account is out of quota or credits, or rate limited. */
const QUOTA_LIMITED =
  /rate.?limit|too many requests|\b429\b|usage limit|out of credits|quota exceeded|hit your (?:[\w-]+ )?limit|RESOURCE_EXHAUSTED|exhausted your capacity/i

/** What the Runtimes print when the Account is signed out: Antigravity "authentication failed or timed out", "Authentication required", "Verification Required" and "...not eligible for Antigravity. Verify your account to continue.", Claude Code "Invalid API key · Please run /login" and "OAuth token has expired", Codex "Not logged in" and "...please log out and sign in again" (authgate-1). */
const SIGNED_OUT =
  /authentication (?:failed|required)|verification required|not eligible for antigravity|not (?:logged|signed) in|please run \/login|invalid api key|oauth token (?:has )?expired|authentication_error|\b401 unauthori[sz]ed|log out and sign in again|refresh token (?:was|has been) (?:already used|revoked|expired)/i

/** The sandbox lacked the toolchain the repository asks for (printed by the CLI's own shell, so only its words say so). */
const TOOLCHAIN =
  /(?:corepack\/pnpm|node \d+).*not accessible inside the sandbox|only (?:\/usr\/bin\/)?node v?10\.\d+|sandbox has only node 10\.\d+|\bbwrap\b.*(?:not found|no such file|failed)|(?:not found|no such file).*\bbwrap\b/i

/** The CLI refused the model name it was given. */
const ADAPTER = /invalid model selection/i

/** Whether a quota-read or failure text says the Account is signed out. */
export const isSignedOut = (text?: string): boolean => SIGNED_OUT.test(text ?? '')

/** Whether a failure text says the Account is out of quota (the quota reader's use; an attempt's failure carries `vendorFailure`'s fields). The reset a message states is not read: a structured one comes from the adapter, else the controller's default applies. */
export const isQuotaLimited = (text?: string): boolean => QUOTA_LIMITED.test(text ?? '')

/** The fields a vendor's failure message states, or undefined when it names none of the kinds (the failure then has no fields and classes `unknown`). */
export function vendorFailure(text: string | undefined): FailureFields | undefined {
  const message = text ?? ''
  // Tested first: a text that also names a limit or a sign-in is a lock.
  if (LOCKED.test(message)) return { kind: 'locked', cause: 'vendor-text' }
  if (QUOTA_LIMITED.test(message)) {
    return { kind: 'quota', cause: 'vendor-text' }
  }
  if (SIGNED_OUT.test(message)) return { kind: 'signed-out', cause: 'vendor-text' }
  if (TOOLCHAIN.test(message)) return { kind: 'toolchain', cause: 'vendor-text' }
  if (ADAPTER.test(message)) return { kind: 'adapter', cause: 'vendor-text' }
  return undefined
}
