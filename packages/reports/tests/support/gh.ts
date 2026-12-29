/** Puts a stand-in `gh` into a directory. A call starts a shell and not a Node program: one process answers all of them. */
import { execFile, fork } from 'node:child_process'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

/** `gh` in `bin`, answered from the state file. The result ends the process that answers. */
export async function standIn(bin: string, state: string): Promise<() => Promise<void>> {
  const calls = join(bin, 'calls')
  await promisify(execFile)('mkfifo', [calls])
  // Its own pipe is open before the call is handed over, so the status cannot be missed.
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
call='${bin}'/$$
mkdir "$call" && mkfifo "$call/status" && exec 3<>"$call/status" || exit 1
printf '%s\\n' "$@" > "$call/args"
case " $* " in *' --input '*) cat > "$call/input";; esac
echo "$call" > '${calls}'
read -r status <&3
cat "$call/out"
cat "$call/err" >&2
rm -r "$call"
exit "$status"
`,
    { mode: 0o755 },
  )
  const child = fork(join(import.meta.dirname, '..', 'fixtures', 'gh.ts'), [state, calls])
  const ended = once(child, 'exit')
  return async () => {
    if (child.connected) child.disconnect()
    await ended
  }
}
