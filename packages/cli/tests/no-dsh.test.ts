// split-5: the thin client does not boot DSH (ADR-0022 decision 3): loading it resolves no `@deepseek-ai/*` module.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const hooks = `
import { appendFileSync } from 'node:fs'
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@deepseek-ai/')) appendFileSync(process.env.SEEN_FILE, specifier + '\\n')
  return next(specifier, context)
}
`
const register = `import { register } from 'node:module'; register('data:text/javascript,' + encodeURIComponent(${JSON.stringify(hooks)}))`

test('loading the thin client imports no @deepseek-ai module', () => {
  const dir = mkdtempSync(join(tmpdir(), 'no-dsh-'))
  try {
    const seen = join(dir, 'seen')
    const client = new URL('../src/client.ts', import.meta.url).href
    const ran = spawnSync(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(register)}`, '--input-type=module', '-e', `await import(${JSON.stringify(client)})`],
      { encoding: 'utf8', env: { ...process.env, SEEN_FILE: seen } },
    )
    assert.equal(ran.status, 0, ran.stderr)
    let found = ''
    try {
      found = readFileSync(seen, 'utf8')
    } catch {
      /* none seen */
    }
    assert.equal(found, '', `the client loads: ${found}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
