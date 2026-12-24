/** What is taken from the operator's names file, and what is refused. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { readNames } from '../src/names.ts'

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-names-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('every field is optional, and a blank label or email is none', async (t) => {
  const path = join(directory(t), 'names.json')
  writeFileSync(path, JSON.stringify({ 'codex/1': {}, 'codex/2': { label: ' ', email: '', resets: [{}] }, 'codex/3': { label: ' Spare ' } }))
  assert.deepEqual(await readNames(path), { result: new Map<string, object>([['codex/1', {}], ['codex/2', { resets: [{}] }], ['codex/3', { label: 'Spare' }]]) })
})

test('a wrong field is named by the number of its entry, never by what the file holds', async (t) => {
  const path = join(directory(t), 'names.json')
  const cases: [unknown, string][] = [
    [['Secret'], 'it is not an object'],
    [null, 'it is not an object'],
    [{ 'codex/1': {}, Secret: 'Secret' }, 'entry 2 is not an object'],
    [{ Secret: { Secret: 1 } }, 'entry 1 has a field that is not label, email or resets'],
    [{ Secret: { label: 7 } }, 'entry 1: label is not text'],
    [{ Secret: { resets: 'Secret' } }, 'entry 1: resets is not a list'],
    [{ Secret: { resets: ['Secret'] } }, 'entry 1: a reset is not an object'],
    [{ Secret: { resets: [{ Secret: 1 }] } }, 'entry 1: a reset has a field that is not name or until'],
    [{ Secret: { resets: [{ name: 7 }] } }, 'entry 1: name of a reset is not text'],
    // Without a zone the time would depend on the machine that reads it.
    [{ Secret: { resets: [{ until: '2026-12-25T07:59:00' }] } }, 'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z'],
    [{ Secret: { resets: [{ until: '2026-13-25T07:59:00Z' }] } }, 'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z'],
    [{ Secret: { resets: [{ until: 'Secret' }] } }, 'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z'],
  ]
  for (const [file, failed] of cases) {
    writeFileSync(path, JSON.stringify(file))
    assert.deepEqual(await readNames(path), { failed }, JSON.stringify(file))
  }
})

// A pipe that nobody writes to would hold the read for ever.
test('what is not a file of at most 1 MiB is not read', { timeout: 10_000 }, async (t) => {
  const dir = directory(t)
  const at = (name: string) => join(dir, name)
  execFileSync('mkfifo', [at('pipe')])
  symlinkSync(at('nowhere'), at('dangling'))
  writeFileSync(at('large'), `{}${' '.repeat(1024 * 1024)}`)
  for (const [path, failed] of [[at('pipe'), 'it is not a file'], [dir, 'it is not a file'], [at('dangling'), 'there is no such file'], [at('large'), 'it is over 1 MiB']] as const) {
    assert.deepEqual(await readNames(path), { failed }, path)
  }
})
