/**
 * The registry of CLI Runtimes, keyed by Runtime name: the one place that knows which Runtime does what. Callers ask it; none branches on a
 * Runtime's name (a test fails if one does). `web` has no adapter here: the runtime-web row serves it.
 */
import type { Runtime } from '../runtimes.ts'
import { antigravity } from './antigravity.ts'
import { claudeCode } from './claude-code.ts'
import { codex, keepRefreshedAuth } from './codex.ts'
import type { CliAdapter } from './types.ts'

export type { CliAdapter, InvocationInput, Preflight, RegisterInput, Staged } from './types.ts'
export { keepRefreshedAuth }

export const ADAPTERS: Record<Runtime, CliAdapter> = { 'claude-code': claudeCode, codex, antigravity }

/** The adapter of a Runtime; undefined for one that is not a CLI (`web`). */
export function adapterFor(runtime: string): CliAdapter | undefined {
  return (ADAPTERS as Record<string, CliAdapter | undefined>)[runtime]
}
