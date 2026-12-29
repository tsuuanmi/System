/**
 * A process of another machine with Node started: each message is one call, for which the program runs from its first line, with
 * arguments, an input and an output of its own. The answer goes back once nothing is left that would keep the program from its end.
 * One call at a time, because the program sets its own environment.
 */
import { PassThrough } from 'node:stream'
import { text } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

// Opened now, so that it is no resource of a call that writes to it.
void process.stderr
let calls = 0
process.on('message', async ({ program, args, path, input }: { program: string; args: string[]; path: string; input: string }) => {
  process.env.PATH = path
  delete process.env.TMPDIR
  process.exitCode = undefined
  process.argv = [process.execPath, program, ...args]
  const [stdin, stdout] = [new PassThrough(), new PassThrough()]
  Object.defineProperties(process, { stdin: { value: stdin, configurable: true }, stdout: { value: stdout, configurable: true } })
  const before = process.getActiveResourcesInfo()
  const left = () => {
    const now = process.getActiveResourcesInfo()
    for (const one of before) if (now.includes(one)) now.splice(now.indexOf(one), 1)
    return now.length
  }
  stdin.end(input)
  const error = await import(`${pathToFileURL(program)}?${++calls}`).then(
    () => '',
    (thrown: Error) => `${thrown.stack}\n`,
  )
  while (left()) await delay(5, undefined, { ref: false })
  const status = error ? 1 : Number(process.exitCode ?? 0)
  process.exitCode = undefined
  process.send!({ status, error, answer: await text(stdout.end()) })
})
// The test, or its death, ends this process.
process.on('disconnect', () => process.exit())
