/**
 * The terminal side of the CLI, shared by the Host-side app row and the thin
 * client: secrets and confirmations from a person. Who is calling and how an
 * error reads are in `@system/host-protocol/client`.
 */
import { operatorId } from '@system/host-protocol/client'

/** Read a secret: hidden on a terminal, or the whole of piped stdin less its final newline. */
export async function readSecret(prompt: string): Promise<string> {
  const stdin = process.stdin
  if (!stdin.isTTY) {
    const chunks: Buffer[] = []
    for await (const chunk of stdin) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks)
      .toString('utf8')
      .replace(/\r?\n$/, '')
  }
  process.stderr.write(prompt)
  stdin.setRawMode(true)
  stdin.resume()
  let value = ''
  try {
    return await new Promise<string>((resolve, reject) => {
      const onData = (chunk: Buffer) => {
        for (const char of chunk.toString('utf8')) {
          if (char === '\r' || char === '\n') {
            stdin.off('data', onData)
            resolve(value)
            return
          }
          if (char === '\u0003') {
            stdin.off('data', onData)
            reject(new Error('cancelled'))
            return
          }
          if (char === '\u007f') value = value.slice(0, -1)
          else value += char
        }
      }
      stdin.on('data', onData)
    })
  } finally {
    stdin.setRawMode(false)
    stdin.pause()
    process.stderr.write('\n')
  }
}

/** Ask up to three times for `expected`; each mismatch says what was typed and what is expected. */
export async function confirmLines(ask: (prompt: string) => Promise<string>, say: (text: string) => void, expected: string, prompt = '> '): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const typed = (await ask(prompt)).trim()
    if (typed === expected) return
    if (attempt < 3) say(`you typed ${JSON.stringify(typed)}; type ${expected} to confirm, or Ctrl-C to cancel\n`)
  }
  throw new Error('the confirmation did not match; nothing was decided')
}

/** One typed line from a human at the terminal; anything else is refused (ADR-0004 decision 3). */
export async function confirmHuman(prompt: string, expected: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error('this decision needs a human at a terminal: stdin is not a terminal, so the caller may be an agent (ADR-0004 decision 3)')
  }
  const { createInterface } = await import('node:readline/promises')
  const lines = createInterface({ input: process.stdin })
  const next = lines[Symbol.asyncIterator]()
  try {
    await confirmLines(
      async (p) => {
        process.stderr.write(p)
        const line = await next.next()
        if (line.done) throw new Error('cancelled: no confirmation was typed; nothing was decided')
        return line.value
      },
      (text) => {
        process.stderr.write(text)
      },
      expected,
      prompt,
    )
  } finally {
    lines.close()
  }
  return operatorId()
}

/** A repeatable option's values, in order (a commander option's collector). */
export const collect = (value: string, previous: string[]): string[] => [...previous, value]
