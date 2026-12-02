/**
 * DSH's real Sandbox provider (`@deepseek-ai/dsh-sandbox-local`, with the System patch) outside a Host, as `ctx.sandbox` is in one: `confine()` is its own call.
 * `unavailable` makes it find no runner, as a machine without bubblewrap or Landlock does.
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const fromRoot = createRequire(new URL('../../../package.json', import.meta.url))
const fromDsh = createRequire(fromRoot.resolve('@deepseek-ai/dsh/package.json'))
const { Context } = (await import(pathToFileURL(fromDsh.resolve('@deepseek-ai/cordis')).href)) as { Context: new () => unknown }
const { LocalSandboxProvider } = (await import(pathToFileURL(fromDsh.resolve('@deepseek-ai/dsh-sandbox-local')).href)) as {
  LocalSandboxProvider: new (ctx: unknown, config: unknown) => LocalSandbox
}

export interface LocalSandbox {
  internals: Record<string, unknown>
  confine(argv: readonly string[], policy: object, signal?: AbortSignal): Promise<{ argv: string[]; enforcement: string }>
}

export function localSandbox(options: { unavailable?: boolean } = {}): LocalSandbox {
  const provider = new LocalSandboxProvider(new Context(), { runnerCommand: [], runnerFailureSignatures: [], probeTimeoutMs: 5000 })
  if (options.unavailable) Object.assign(provider.internals, { probeBwrap: () => false, probeLandlock: () => 'unusable' })
  return provider
}
