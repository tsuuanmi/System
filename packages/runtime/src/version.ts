/** Which version of its CLI an Attempt ran: asked of the program beside the turn, which never waits for the answer. */
import { stat } from 'node:fs/promises'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { programOf, spawn, workerEnv, type Machine } from './index.ts'

/** How long a CLI may take to print its version, also on a busy machine. */
const ANSWER_MS = 30_000
/** The most that is kept of what it prints. A version is one short line. */
const ANSWER_BYTES = 1024

/** The version in what `--version` of a CLI printed: one line that holds it alone, or after the name of the program and before a note in brackets. Undefined for anything else. */
export const versionIn = (printed: string): string | undefined =>
  /^(?:[A-Za-z][\w-]* )?(\d{1,9}(?:\.\d{1,9}){1,3}(?:[-+][\w.+-]{1,50})?)(?: \([^()\n]*\))?$/.exec(printed.trim())?.[1]

/** Begins to learn the version of the CLI as its turn starts, and gives a call that says it as far as it is known by then. */
export type AskVersion = () => () => string | undefined

/**
 * The `AskVersion` of a row. The program is asked once for as long as its file stays the same, whatever it answered, so an
 * update shows in the next Attempt. A launcher that stays the same while it starts another program hides the update of that one.
 */
export function cliVersion(
  command: string,
  { subprocess, namespace }: { subprocess: SubprocessRuntime; namespace?: Machine['namespace'] },
  env = workerEnv,
): AskVersion {
  let last: { program: string; version: Promise<string | undefined> } | undefined
  /** What tells the program file from the one that an update puts in its place. */
  const current = async () => {
    const path = programOf(command)
    if (path === undefined) return undefined
    const { dev, ino, size, mtimeNs, ctimeNs } = await stat(path, { bigint: true })
    return [path, dev, ino, size, mtimeNs, ctimeNs].join(' ')
  }
  const ask = async (program: string) => {
    const handle = spawn(subprocess, {
      argv: [command, '--version'],
      cwd: '/',
      env: env(),
      stdin: '',
      signal: AbortSignal.timeout(ANSWER_MS),
      namespace,
      stdoutBytes: ANSWER_BYTES,
    })
    const { exitCode } = await handle.done
    // Replaced while it was asked, either of the two can have answered.
    return exitCode === 0 && (await current()) === program ? versionIn(handle.stdout()) : undefined
  }
  const learn = async () => {
    const program = await current()
    if (program === undefined) return undefined
    if (last?.program !== program) last = { program, version: ask(program).catch(() => undefined) }
    return last.version
  }
  return () => {
    let known: string | undefined
    learn().then(
      (version) => (known = version),
      () => {},
    )
    return () => known
  }
}
