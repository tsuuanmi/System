/** Puts a stand-in `gh` into a directory. A call starts a shell and not a Node program: one process answers all of them. */
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { writeGh } from './calls.ts'

/** `gh` in `bin`, answered from the state file. The result ends the process that answers. */
export async function standIn(bin: string, state: string): Promise<() => Promise<void>> {
  const calls = join(bin, 'calls')
  writeGh(join(bin, 'gh'), calls)
  const child = fork(join(import.meta.dirname, '..', 'fixtures', 'gh.ts'), [state, calls])
  const ended = once(child, 'exit')
  return async () => {
    if (child.connected) child.disconnect()
    await ended
  }
}
