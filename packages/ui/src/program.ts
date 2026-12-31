/**
 * The program of the page: WebAssembly made of the Blood sources in `blood/`, kept in the repository so that the Host needs no Blood.
 * `node packages/ui/bin/build.ts` makes it anew. It is kept compressed, with a file beside it that says of which sources it is.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const SOURCES = join(import.meta.dirname, '../blood')
export const BUILT = join(import.meta.dirname, 'page/program.wasm.br')
export const BUILT_OF = join(import.meta.dirname, 'page/program.json')

const hashOf = (...parts: (string | Buffer)[]) => {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part).update('\0')
  return hash.digest('hex')
}

/** What tells the sources, with the version of Blood that `package.blood` names, from any others. */
export const sourcesHash = (): string =>
  hashOf(
    ...readdirSync(SOURCES)
      .filter((name) => name.endsWith('.blood'))
      .sort()
      .flatMap((name) => [name, readFileSync(join(SOURCES, name))]),
  )

/** The program as it is sent, compressed with Brotli, and its address, which changes with it: a browser keeps it until then. */
export function readProgram(): { bytes: Buffer; url: string } {
  const bytes = readFileSync(BUILT)
  return { bytes, url: `program.wasm?${hashOf(bytes).slice(0, 16)}` }
}
