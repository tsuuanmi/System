/** Makes the program of the page anew from `blood/`, with the `blood` of the PATH, whose version `package.blood` names. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { BUILT, BUILT_OF, SOURCES, hashOf, sourcesHash } from '../src/program.ts'

const folder = mkdtempSync(join(tmpdir(), 'ui-program-'))
try {
  const out = join(folder, 'program.wasm')
  const options = ['--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '--opt', 'z', '-o', out]
  const { status, error } = spawnSync('blood', ['build', 'dashboard.ui_all', ...options], { cwd: SOURCES, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) throw new Error('blood did not build it')
  const wasm = readFileSync(out)
  const params = { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: wasm.length }
  const bytes = brotliCompressSync(wasm, { params })
  writeFileSync(BUILT, bytes)
  writeFileSync(BUILT_OF, `${JSON.stringify({ sources: sourcesHash(), built: hashOf(bytes) }, null, 2)}\n`)
  console.log(`${wasm.length} bytes, ${bytes.length} compressed`)
} finally {
  rmSync(folder, { recursive: true, force: true })
}
