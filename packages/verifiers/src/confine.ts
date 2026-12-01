/**
 * A verifier's check in DSH's Sandbox (`ctx.sandbox.confine`, ADR-0023, Item sbx-6): the policy is the Attempt's builder of
 * runtime-cli (`attemptPolicy`) with the check's scratch directory as the Attempt root, so the worktree and the scratch HOME are writable,
 * the passwd home and `$DSH_HOME/system` are hidden, the toolchain on PATH is read-only and the network is kept.
 * A Sandbox that is not mounted, cannot start or enforces less than `full` refuses the check (cause `load`): it never runs unconfined.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { attemptPolicy, type Confiner, type Workspace } from '@system/runtime-cli/contract'

/** The Sandbox as a verifier gets it: undefined when `ctx.sandbox` is not mounted. */
export type SandboxGetter = () => Confiner | undefined

/** Why a check was refused its Sandbox. */
export class SandboxRefused extends Error {}

/** `$DSH_HOME/system`, as the Host resolves it. */
export const stateDir = (): string => join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'system')

/**
 * `argv` wrapped for the Sandbox, with the paths the check needs: `scratch` is its root and HOME, `cwd` its worktree, `env` its variables
 * (PATH names the toolchain), `extraFiles` files bound back read-write (a socket the check must reach). Throws `SandboxRefused`.
 */
export async function confine(sandbox: SandboxGetter, argv: string[], where: { scratch: string; cwd: string; env: Record<string, string | undefined>; extraFiles?: string[]; signal?: AbortSignal }): Promise<string[]> {
  const confiner = sandbox()
  if (!confiner) throw new SandboxRefused('the sandbox layer cannot start: the sandbox service (the sandbox-local row) is not mounted')
  const ws = { root: where.scratch, home: where.scratch, work: where.cwd } as Workspace
  const env = Object.fromEntries(Object.entries(where.env).filter((e): e is [string, string] => typeof e[1] === 'string'))
  try {
    const policy = attemptPolicy(ws, { state: stateDir(), command: argv[0]!, env })
    const confined = await confiner.confine(argv, { ...policy, writableFiles: [...policy.writableFiles, ...(where.extraFiles ?? [])] }, where.signal)
    if (confined.enforcement !== 'full') throw new SandboxRefused(`the sandbox layer cannot start: the runner enforces ${confined.enforcement}, not full`)
    return confined.argv
  } catch (error) {
    if (error instanceof SandboxRefused) throw error
    throw new SandboxRefused(`the sandbox layer cannot start: ${(error as Error).message}`)
  }
}
