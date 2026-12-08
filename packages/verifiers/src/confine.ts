/**
 * A `code.required-checks` check in DSH's Sandbox (`ctx.sandbox.confine`, ADR-0023, Item sbx-6; `release.install-check` is not confined, Item sbx-7): the policy is the Attempt's builder (`attemptPolicy` of @system/attempt)
 * with the check's scratch directory as the Attempt root, so the worktree and the scratch HOME are writable,
 * the passwd home and `$DSH_HOME/system` are hidden, the toolchain on PATH is read-only and the network is kept.
 * A Sandbox that is not mounted, cannot start or enforces less than `full` refuses the check (cause `load`): it never runs unconfined.
 */
import { realpathSync, statSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { dshHomeFromEnv, installDir } from '@system/work/contract'
import { attemptPolicy, liesIn, type Confiner, type Workspace } from '@system/attempt'

/** The Sandbox as a verifier gets it: undefined when `ctx.sandbox` is not mounted. */
export type SandboxGetter = () => Confiner | undefined

/** Why a check was refused its Sandbox. */
export class SandboxRefused extends Error {}

/** `$DSH_HOME/system`, as the Host resolves it. */
const stateDir = (): string => join(dshHomeFromEnv(), 'system')

/** The real path of `path` (the Sandbox mounts real paths), or `path` itself when it cannot be resolved. */
const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * Items sbxenv-1 to sbxenv-5, sbxenv-8: how the Sandbox's hidden paths (the passwd home, the Host state `$DSH_HOME/system`, the Host's install directory, ADR-0023)
 * and the checks' scratch parent (`tmpdir()`) treat the real path `target`:
 * `refused` when it lies strictly in the Host state or the install directory, `unbound` when it is one of the four or holds one (`/`, `/home`: no bind of it can leave them hidden), else `bind`.
 */
function hiddenKind(target: string): 'refused' | 'unbound' | 'bind' {
  const home = real(userInfo().homedir)
  const state = real(stateDir())
  const install = real(installDir())
  const scratchParent = real(tmpdir())
  if ([home, state, install, scratchParent].some((h) => liesIn(target, h))) return 'unbound'
  if (liesIn(state, target) || liesIn(install, target)) return 'refused'
  return 'bind'
}

/** A real path a `checkEnv` value binds: writable when one of its names is in `checkWritable`, a directory or a file as it was when `envBinds` resolved it; `name` is its first `NAME=value`. */
export type EnvBind = { path: string; writable: boolean; directory: boolean; name: string }

/**
 * Items sbxenv-1 to sbxenv-5, sbxenv-7, sbxenv-8: the binds of the absolute `checkEnv` values, each resolved once, before the checkout; `confine` binds this list and resolves nothing again.
 * Left unbound: a value that does not resolve (a path list, a directory a check creates, any other string), and a read-only one whose real path is the home, the Host state or the
 * install directory or holds one of them. Refused as `NAME=value`: a value whose real path lies in the Host state or the install directory, a `checkWritable` name whose value
 * would be left unbound, and any bind whose real path lies in another bind that is writable (with nothing bound inside a writable path, a check cannot change a component of another bind's path).
 * `sbxenv-8` refuses a `checkWritable` value whose real path is `tmpdir()` (a read-only one is left unbound), as `NAME=value`.
 * A path named twice is bound once, writable when any of its names is in `checkWritable`.
 */
export function envBinds(given: Record<string, string>, writable: readonly string[]): { binds: EnvBind[]; env: Record<string, string> } | { refused: string } {
  const names = new Set(writable)
  const found = new Map<string, EnvBind>()
  const env: Record<string, string> = { ...given }
  for (const [name, value] of Object.entries(given)) {
    if (!isAbsolute(value)) continue
    let path: string
    let directory: boolean
    try {
      path = realpathSync(value)
      directory = statSync(path).isDirectory()
    } catch {
      continue
    }
    const kind = hiddenKind(path)
    if (kind === 'refused' || (kind === 'unbound' && names.has(name))) return { refused: `${name}=${value}` }
    if (kind === 'unbound') continue
    env[name] = path
    const was = found.get(path)
    found.set(path, { path, directory, writable: (was?.writable ?? false) || names.has(name), name: was?.name ?? `${name}=${value}` })
  }
  const binds = [...found.values()]
  for (const b of binds) if (binds.some((o) => o.writable && o.path !== b.path && liesIn(o.path, b.path))) return { refused: b.name }
  return { binds, env }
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
    /** What `envBinds` gave `requiredChecks` before the checkout: bound as given, nothing is resolved again. */
    binds?: readonly EnvBind[]
    signal?: AbortSignal
  },
): Promise<string[]> {
  const confiner = sandbox()
  if (!confiner) throw new SandboxRefused('the sandbox layer cannot start: the sandbox service (the sandbox-local row) is not mounted')
  const ws = { root: where.scratch, home: where.scratch, work: where.cwd } as Workspace
  const env = Object.fromEntries(Object.entries(where.env).filter((e): e is [string, string] => typeof e[1] === 'string'))
  try {
    const policy = attemptPolicy(ws, { state: stateDir(), command: argv[0]!, env, writesRepository: true, release: undefined })
    // Item sbxenv-5 to sbxenv-8: a bind inside a root the policy makes writable (the workspace, the git common dir) could be retargeted by a check
    // and is refused; a writable bind holding a writable root, or holding or lying in a read-only root, is refused; a read-only one holding a writable root is left unbound.
    const roots = [policy.workspaceRoot, ...policy.additionalWritableRoots]
    // A copy taken before the loop: a read-only `checkEnv` bind pushed below may hold a writable one, which is not a read-only root of the policy.
    const readOnly = [...policy.readOnlyRoots]
    for (const { path, writable, directory, name } of where.binds ?? []) {
      if (roots.some((r) => liesIn(r, path)))
        throw new SandboxRefused(`the sandbox layer cannot start: checkEnv names a path inside a writable root: ${name} (fix the verifiers row's checkEnv)`)
      const overlapped = writable ? readOnly.find((r) => liesIn(path, r) || liesIn(r, path)) : undefined
      if (overlapped !== undefined)
        throw new SandboxRefused(
          `the sandbox layer cannot start: checkEnv writable path overlaps the read-only root ${overlapped}: ${name} (fix the verifiers row's checkEnv)`,
        )
      if (roots.some((r) => liesIn(path, r))) {
        if (writable)
          throw new SandboxRefused(`the sandbox layer cannot start: checkEnv writable path holds a writable root: ${name} (fix the verifiers row's checkEnv)`)
        continue
      }
      if (writable) (directory ? policy.additionalWritableRoots : policy.writableFiles).push(path)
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
