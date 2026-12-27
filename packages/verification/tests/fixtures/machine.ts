/**
 * Another machine with the program (`bin/check-machine.ts`) loaded: each message is one call, for which the program runs from
 * its first line, with an input and an output of its own. One call at a time, because the program sets its own environment.
 */
import { PassThrough } from 'node:stream'
import { text } from 'node:stream/consumers'

let last = Promise.resolve()
let calls = 0
process.on('message', ({ id, program, path, input }: { id: number; program: string; path: string; input: string }) => {
  last = last.then(async () => {
    process.env.PATH = path
    delete process.env.TMPDIR
    const [stdin, stdout] = [new PassThrough(), new PassThrough()]
    Object.defineProperties(process, { stdin: { value: stdin, configurable: true }, stdout: { value: stdout, configurable: true } })
    stdin.end(input)
    const error = await import(`${program}?${++calls}`).then(() => undefined, (thrown: Error) => String(thrown.stack))
    process.send!({ id, error, answer: await text(stdout.end()) })
  })
})
// The test, or its death, ends this process.
process.on('disconnect', () => process.exit())
