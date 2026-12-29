/**
 * Puts the stand-in `gh` and a stand-in gate into a directory. A call starts a shell and not a Node program: the process of
 * the test answers it, from the state file beside the checkout that the call runs in. Only what a process has to show (it
 * hangs, takes its time, is ended by a signal, leaves a process or says very much) is left to the Node program, which then takes the place of the shell.
 */
import { writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { readState } from '../../../work/tests/fixtures/ghstate.ts'
import { judged } from './approve-gate.ts'
import { answered } from './approve-gh.ts'

/** `gh`, a program, and `gate`, a script for bash, in `bin`. The result ends the answers. */
export async function standIns(bin: string): Promise<() => void> {
  const server = createServer((socket) => {
    let said = ''
    // A caller that was killed takes no answer.
    socket.on('error', () => {})
    socket.setEncoding('utf8').on('data', (chunk) => {
      said += chunk
      const [name, cwd, prompts, input, count, ...args] = said.split('\0')
      // The last field ends with a NUL as well.
      if (count === undefined || args.length <= Number(count)) return
      args.pop()
      try {
        const file = join(cwd!, '..', 'gh.json')
        const { gate } = readState(file)
        const found =
          name === 'gh'
            ? answered(file, args, () => input!, prompts)
            : gate.hang || gate.floods || gate.delay || gate.leaves || gate.escapes
              ? 'program'
              : judged(cwd!, args)
        socket.end(typeof found === 'string' ? 'program\0' : `${found.status}\0${found.err}\0${found.out}\0`)
      } catch (error) {
        // A fault of a call, such as one from another directory, ends that call, as it would end the program.
        socket.end(`1\0${error}\0\0`)
      }
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  for (const name of ['gh', 'gate'])
    writeFileSync(
      join(bin, name),
      `#!/bin/bash
input=
[[ "$*" != *--body-file* ]] || IFS= read -r -d '' input
exec 3<>/dev/tcp/127.0.0.1/${port} || exit 1
printf '%s\\0' ${name} "$PWD" "$GH_PROMPT_DISABLED" "$input" $# "$@" >&3
IFS= read -r -d '' status <&3
if [ "$status" = program ]; then
  export GH_STATE="$PWD/../gh.json"
  exec 3>&- '${process.execPath}' '${join(import.meta.dirname, `approve-${name}.ts`)}' "$@"
fi
IFS= read -r -d '' err <&3
IFS= read -r -d '' out <&3
printf %s "$err" >&2
printf %s "$out"
exit "$status"
`,
      { mode: 0o755 },
    )
  return () => {
    server.close()
  }
}
