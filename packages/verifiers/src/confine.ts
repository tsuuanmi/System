/**
 * A `code.required-checks` check in DSH's Sandbox (`ctx.sandbox.confine`, ADR-0023, Item sbx-6; `release.install-check` is not confined, Item sbx-7): the policy is the Attempt's builder (`attemptPolicy` of @system/attempt)
 * with the check's scratch directory as the Attempt root, so the worktree and the scratch HOME are writable,
 * the passwd home and `$DSH_HOME/system` are hidden, the toolchain on PATH is read-only and the network is kept.
 * A Sandbox that is not mounted, cannot start or enforces less than `full` refuses the check (cause `load`): it never runs unconfined.
 */
import { realpathSync, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { dshHomeFromEnv, installDir } from '@system/work/contract'
import { attemptPolicy, type Confiner, type Workspace } from '@system/attempt'

/** The Sandbox as a verifier gets it: undefined when `ctx.sandbox` is not mounted. */
export type SandboxGetter = () => Confiner | undefined

/** Why a check was refused its Sandbox. */
export class SandboxRefused extends Error {}

/** `$DSH_HOME/system`, as the Host resolves it. */
const stateDir = (): string => join(dshHomeFromEnv(), 'system')

const inside = (dir: string, path: string) => {
  const r = relative(dir, path)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** The real path of `path` (the Sandbox mounts real paths), or `path` itself when it cannot be resolved. */
const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * Items sbxenv-1 to sbxenv-3: whether the real path `target` is, contains or lies in what the Sandbox hides: the passwd home (or a directory holding it),
 * the Host state (`$DSH_HOME/system`, `$DSH_HOME` included) or the Host's install directory (its releases, `bin` and `profile.yml`, ADR-0023).
 */
function hidden(target: string): boolean {
  const home = real(userInfo().homedir)
  const state = real(stateDir())
  const install = real(installDir())
  return inside(target, home) || inside(state, target) || inside(target, state) || inside(install, target) || inside(target, install)
}

/** A real path a `checkEnv` value binds, writable when one of its names is in `checkWritable`. */
export type EnvBind = { path: string; writable: boolean }

/**
 * Items sbxenv-1 to sbxenv-4: the binds of the absolute `checkEnv` values, each resolved once (the Sandbox resolves the path again when it mounts it).
 * A value that does not resolve (a path list, a directory a check creates, any other string) is left unbound. The first value refused is `NAME=value`: one whose
 * real path is hidden, or one bound read-only whose real path lies in a path bound writable (a check could retarget a link there before the Sandbox mounts it).
 * A path named twice is bound once, writable when any of its names is in `checkWritable`.
 */
export function envBinds(given: Record<string, string>, writable: readonly string[]): { binds: EnvBind[] } | { refused: string } {
  const names = new Set(writable)
  const found = new Map<string, { rw: boolean; names: string[] }>()
  for (const [name, value] of Object.entries(given)) {
    if (!isAbsolute(value)) continue
    let path: string
    try {
      path = realpathSync(value)
    } catch {
      continue
    }
    if (hidden(path)) return { refused: `${name}=${value}` }
    const was = found.get(path) ?? { rw: false, names: [] }
    found.set(path, { rw: was.rw || names.has(name), names: [...was.names, `${name}=${value}`] })
  }
  const binds = [...found].map(([path, f]) => ({ path, writable: f.rw }))
  for (const [path, f] of found) {
    if (f.rw) continue
    if (binds.some((b) => b.writable && b.path !== path && inside(b.path, path))) return { refused: f.names[0]! }
  }
  return { binds }
}

/**
 * `argv` wrapped for the Sandbox, with the paths the check needs: `scratch` is its root and HOME, `cwd` its worktree, `env` its variables
 * (PATH names the toolchain). Throws `SandboxRefused`.
 */
export async function confine(
  sandbox: SandboxGetter,
  argv: string[],
  where: {
    scratch: string
    cwd: string
    env: Record<string, string | undefined>
    given?: Record<string, string>
    writable?: readonly string[]
    /** What `envBinds` gave before the checkout: a different answer now refuses the check. */
    expect?: EnvBind[]
    signal?: AbortSignal
  },
): Promise<string[]> {
  const confiner = sandbox()
  if (!confiner) throw new SandboxRefused('the sandbox layer cannot start: the sandbox service (the sandbox-local row) is not mounted')
  const ws = { root: where.scratch, home: where.scratch, work: where.cwd } as Workspace
  const env = Object.fromEntries(Object.entries(where.env).filter((e): e is [string, string] => typeof e[1] === 'string'))
  try {
    const policy = attemptPolicy(ws, { state: stateDir(), command: argv[0]!, env, writesRepository: true, release: undefined })
    // Item sbxenv-4: the binds are resolved once (`envBinds`); `requiredChecks` resolved them before the checkout, and a change since then refuses the check.
    const now = envBinds(where.given ?? {}, where.writable ?? [])
    if ('refused' in now)
      throw new SandboxRefused(
        `the sandbox layer cannot start: checkEnv names a path the Sandbox cannot bind: ${now.refused} (fix the verifiers row's checkEnv)`,
      )
    if (where.expect && JSON.stringify(where.expect) !== JSON.stringify(now.binds))
      throw new SandboxRefused(
        `the sandbox layer cannot start: a checkEnv path changed after it was checked (was ${JSON.stringify(where.expect.map((b) => b.path))}, now ${JSON.stringify(now.binds.map((b) => b.path))}; checkEnv: ${Object.keys(where.given ?? {}).join(', ')})`,
      )
    for (const { path, writable } of now.binds) {
      if (writable) (statSync(path).isDirectory() ? policy.additionalWritableRoots : policy.writableFiles).push(path)
      else policy.readOnlyRoots.push(path)
    }
    const confined = await confiner.confine(argv, policy, where.signal)
    if (confined.enforcement !== 'full') throw new SandboxRefused(`the sandbox layer cannot start: the runner enforces ${confined.enforcement}, not full`)
    return confined.argv
  } catch (error) {
    if (error instanceof SandboxRefused) throw error
    throw new SandboxRefused(`the sandbox layer cannot start: ${(error as Error).message}`)
  }
}
