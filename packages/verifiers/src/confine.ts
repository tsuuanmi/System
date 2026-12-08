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
    // Items sbxenv-1 to sbxenv-3: each `checkEnv` value that is an absolute path is resolved once; that real path is tested against what the Sandbox hides and bound, read-only
    // unless one of its names is in `checkWritable`. One that is gone or hidden refuses the check: it is never skipped.
    // The Sandbox applies a later mount over an earlier one, so a writable directory holding a read-only PATH directory leaves that directory read-only (tests/sandbox.test.ts).
    const writable = new Set(where.writable ?? [])
    const bound = new Map<string, boolean>()
    for (const [name, value] of Object.entries(where.given ?? {})) {
      if (!isAbsolute(value)) continue
      let path: string
      try {
        path = realpathSync(value)
      } catch {
        throw new SandboxRefused(`the sandbox layer cannot start: checkEnv names a path that is gone: ${name}=${value}`)
      }
      if (hidden(path))
        throw new SandboxRefused(
          `the sandbox layer cannot start: checkEnv names a path the Sandbox hides (the home, the Host's state or its install): ${name}=${value} (fix the verifiers row's checkEnv)`,
        )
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
