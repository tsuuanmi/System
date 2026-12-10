/** What one CLI Runtime must provide; everything that differs between Runtimes lives behind it. */
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { AttemptSummary, Progress, Tier } from '@system/work'
import type { Account } from '../agent.ts'
import type { Observed, QuotaCache, QuotaEvent } from '../quota.ts'
import type { Invocation, Parsed, Runtime } from '../runtimes.ts'
import type { Workspace } from '@system/attempt'

export interface InvocationInput {
  command: string
  ws: Workspace
  prompt: string
  model?: string
  /** The attempt changes a repository. */
  codeWrite: boolean
  /** The staged credential's variables. */
  env: Record<string, string>
  /** The Account's `sandbox` option: the process runs in the layer of sandbox.ts (agent.ts wraps it); recorded in the scope. */
  sandbox?: boolean
}

/** A credential staged in a directory: its variables, and what to do once the CLI is done (keep a refreshed login). */
export interface Staged {
  env: Record<string, string>
  finish(): void | Promise<void>
}

export type Preflight = { failed: string } | { stage(dir: string): Staged | Promise<Staged> }

/** What an adapter reads from an account's profile entry to register it. */
export interface RegisterInput {
  account: {
    ref: string
    tokenRef?: string
    claudeHome?: string
    codexHome?: string
    agyHome?: string
    quotaGroup?: string
    models?: Partial<Record<Tier, string>>
  }
  /** The Account being built; the adapter sets its credential fields and hooks. */
  resolved: Account
  command: string
  /** The DSH subprocess service the quota reader spawns through. */
  subprocess: SubprocessRuntime
  credentials: CredentialProvider
  /** A path relative to $DSH_HOME/system. */
  home(relative: string): string
  quota: { ttlMs?: number; now?: () => number /** How long a quota reader waits for its CLI's next output (idle, not total). */; readIdleMs?: number }
  /** The row's `ctx.logger`: a quota observation that cannot be written is logged. */
  logger?: { error(line: string): void }
  observations?: { get(ref: string): Observed | undefined; put(ref: string, observed: Observed): Promise<unknown> }
}

export interface ParseOptions {
  /** When false (e.g. `ask`), skip the structured final-result check. */
  structured?: boolean
  ws?: Workspace
}

export interface CliAdapter {
  readonly runtime: Runtime
  /** The Provider (GLOSSARY) that holds the sign-in of the Runtime's Accounts. */
  readonly provider: string
  /** The CLI's name, resolved on PATH when the account names none. */
  readonly defaultCommand: string
  /** What accounts share one slot: those with the same key run one attempt at a time (antigravity: the resolved agyHome). Absent: the Account's ref is the key. */
  slotKey?(account: Account): string | undefined
  /** Run `fn` while no other use of the Account's sign-in runs, such as an attempt of another Account or a quota read of the same home. Absent: at once. */
  exclusive?<T>(account: Account, fn: () => Promise<T>): Promise<T>
  /** The account's credential problem, or how to stage it in a directory: checked before anything is prepared. */
  preflight(account: Account): Promise<Preflight>
  invocation(input: InvocationInput): Invocation
  parse(stdout: string, options?: ParseOptions): Parsed
  /** A reader of the stdout so far, called as it grows. */
  progress(): (stdout: string) => Progress
  summarize(output: string): AttemptSummary
  /** The quota windows a stream reported, for the Runtimes that report them. */
  rateLimitEvents?(stdout: string): QuotaEvent[]
  /** The provider's account ID from the files in `dir`, or undefined. */
  accountId(dir: string): string | undefined
  /** Check the credential, set the Account's fields and build its quota reader (none for an Account System cannot read, which routing ranks as unreadable); throws why the account cannot register. */
  register(input: RegisterInput): Promise<{ quota?: QuotaCache; providerAccount?: string }>
}
