/**
 * The program of the page: WebAssembly made of the Blood sources in `blood/`, kept in the repository so that the Host needs no Blood.
 * `node packages/ui/bin/build.ts` makes it anew. It is kept compressed, with a file beside it that says of which sources it is.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

export const SOURCES = join(import.meta.dirname, '../blood')
export const BUILT = join(import.meta.dirname, 'page/program.wasm.br')
export const BUILT_OF = join(import.meta.dirname, 'page/program.json')

export const hashOf = (...parts: (string | Buffer)[]) => {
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

/**
 * The program, compressed with Brotli and whole, its address, which changes with it, so that a browser keeps it until then, and the sum by
 * which a browser refuses another one.
 */
export function readProgram(): { bytes: Buffer; whole: Buffer; url: string; sum: string } {
  const bytes = readFileSync(BUILT)
  const whole = brotliDecompressSync(bytes)
  return { bytes, whole, url: `program.wasm?${hashOf(bytes).slice(0, 16)}`, sum: `sha256-${createHash('sha256').update(whole).digest('base64')}` }
}
