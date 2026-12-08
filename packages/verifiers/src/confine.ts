/**
 * A `code.required-checks` check in DSH's Sandbox (`ctx.sandbox.confine`, ADR-0023, Item sbx-6; `release.install-check` is not confined, Item sbx-7): the policy is the Attempt's builder (`attemptPolicy` of @system/attempt)
 * with the check's scratch directory as the Attempt root, so the worktree and the scratch HOME are writable,
 * the passwd home and `$DSH_HOME/system` are hidden, the toolchain on PATH is read-only and the network is kept.
 * A Sandbox that is not mounted, cannot start or enforces less than `full` refuses the check (cause `load`): it never runs unconfined.
 */
import { existsSync, realpathSync, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { dshHomeFromEnv } from '@system/work/contract'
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
 * Items sbxenv-1, sbxenv-2: the first `checkEnv` value that is an absolute path whose real path is the passwd home, contains it or the Host state
 * (`$DSH_HOME` included), or lies under `$DSH_HOME/system` (a link into them as well), as `NAME=path`.
 */
export function exposedEnvPath(env: Record<string, string>): string | undefined {
  const home = real(userInfo().homedir)
  const state = real(stateDir())
  const name = Object.keys(env).find((k) => {
    const v = env[k]!
    if (!isAbsolute(v) || !existsSync(v)) return false
    const target = real(v)
    return inside(target, home) || inside(state, target) || inside(target, state)
  })
  return name ? `${name}=${env[name]}` : undefined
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
    signal?: AbortSignal
  },
): Promise<string[]> {
  const confiner = sandbox()
  if (!confiner) throw new SandboxRefused('the sandbox layer cannot start: the sandbox service (the sandbox-local row) is not mounted')
  const ws = { root: where.scratch, home: where.scratch, work: where.cwd } as Workspace
  const env = Object.fromEntries(Object.entries(where.env).filter((e): e is [string, string] => typeof e[1] === 'string'))
  try {
    const policy = attemptPolicy(ws, { state: stateDir(), command: argv[0]!, env, writesRepository: true, release: undefined })
    // Items sbxenv-1, sbxenv-2: each `checkEnv` value that is an absolute path that exists is bound by its real path, once, read-only unless one of its names is in `checkWritable`.
    // The Sandbox applies a later mount over an earlier one, so a writable directory holding a read-only PATH directory leaves that directory read-only (tests/sandbox.test.ts).
    const writable = new Set(where.writable ?? [])
    const bound = new Map<string, boolean>()
    for (const [name, value] of Object.entries(where.given ?? {})) {
      if (!isAbsolute(value) || !existsSync(value)) continue
      const path = real(value)
      bound.set(path, (bound.get(path) ?? false) || writable.has(name))
    }
    for (const [path, rw] of bound) {
      if (rw) (statSync(path).isDirectory() ? policy.additionalWritableRoots : policy.writableFiles).push(path)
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
