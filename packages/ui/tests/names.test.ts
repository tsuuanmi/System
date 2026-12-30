/** What is taken from the operator's names file, and what is refused. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs, { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { readNames, writeLabel } from '../src/names.ts'

function directory(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-names-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('every field is optional, and a blank email is none', async (t) => {
  const path = join(directory(t), 'names.json')
  writeFileSync(path, JSON.stringify({ 'codex/1': {}, 'codex/2': { email: ' ', resets: [{}] }, 'codex/3': { label: ' Spare ' } }))
  assert.deepEqual(await readNames(path), {
    result: new Map<string, object>([
      ['codex/1', {}],
      ['codex/2', { resets: [{}] }],
      ['codex/3', { label: 'Spare' }],
    ]),
  })
})

test('a wrong field is named by the number of its entry, never by what the file holds', async (t) => {
  const path = join(directory(t), 'names.json')
  const cases: [unknown, string][] = [
    [['Secret'], 'it is not an object'],
    [null, 'it is not an object'],
    [{ 'codex/1': {}, Secret: 'Secret' }, 'entry 2 is not an object'],
    [{ Secret: { Secret: 1 } }, 'entry 1 has a field that is not label, email or resets'],
    [{ Secret: { label: 7 } }, 'entry 1: label is not text'],
    [{ Secret: { email: ['Secret'] } }, 'entry 1: email is not text'],
    [{ Secret: { resets: 'Secret' } }, 'entry 1: resets is not a list'],
    [{ Secret: { resets: ['Secret'] } }, 'entry 1: a reset is not an object'],
    [{ Secret: { resets: [{ Secret: 1 }] } }, 'entry 1: a reset has a field that is not name or until'],
    [{ Secret: { resets: [{ name: 7 }] } }, 'entry 1: name of a reset is not text'],
    // Without a zone the time would depend on the machine that reads it.
    [{ Secret: { resets: [{ until: '2026-12-25T07:59:00' }] } }, 'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z'],
    [{ Secret: { resets: [{ until: '2026-13-25T07:59:00Z' }] } }, 'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z'],
    [{ Secret: { resets: [{ until: 'Secret' }] } }, 'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z'],
    ...['2026-02-30T07:59:00Z', '2026-04-31T07:59:00Z', '2026-12-25T24:00:00Z', '2027-02-29T07:59:00+07:00'].map((until): [unknown, string] => [
      { Secret: { resets: [{ until }] } },
      'entry 1: until of a reset is not a time such as 2026-12-25T07:59:00Z',
    ]),
    ...['', '   ', '\u200b', ' \u3164\u2060 ', '\u2800'].map((label): [unknown, string] => [{ Secret: { label } }, 'entry 1: label shows nothing']),
    ...['codex/2', ' codex/2 ', 'co\u200bdex/2', '\uff43odex/2'].map((label): [unknown, string] => [
      { 'codex/1': { label } },
      'entry 1: label has the form of the ref of another Account',
    ]),
    [{ 'codex/1': { label: 'Night work' }, 'codex/2': { label: ' Night  work\u200b' } }, 'entry 2: label is also that of another entry'],
    [{ Secret: { label: 'x'.repeat(41) } }, 'entry 1: label is over 40 characters'],
    [{ Secret: { resets: Array.from({ length: 21 }, () => ({})) } }, 'entry 1: resets are more than 20'],
  ]
  for (const [file, failed] of cases) {
    writeFileSync(path, JSON.stringify(file))
    assert.deepEqual(await readNames(path), { failed }, JSON.stringify(file))
  }
})

test('what is at a limit is taken: 40 characters, 20 resets, its own ref, and 29 February of a leap year', async (t) => {
  const path = join(directory(t), 'names.json')
  const resets = Array.from({ length: 20 }, () => ({ until: '2028-02-29T23:59:00Z' }))
  writeFileSync(path, JSON.stringify({ 'codex/1': { label: '\u{1f319}'.repeat(40), resets }, 'codex/2': { label: 'codex/2' } }))
  const read = await readNames(path)
  assert.ok('result' in read, JSON.stringify(read))
  assert.equal(read.result.get('codex/1')!.resets!.length, 20)
})

// A pipe that nobody writes to would hold the read for ever.
test('what is not a file of at most 1 MiB is not read', async (t) => {
  const dir = directory(t)
  const at = (name: string) => join(dir, name)
  execFileSync('mkfifo', [at('pipe')])
  symlinkSync(at('nowhere'), at('dangling'))
  writeFileSync(at('large'), `{}${' '.repeat(1024 * 1024)}`)
  // In a process of its own, which can be ended: an open that waits for a writer would keep this one running.
  const code = `const { readNames } = await import(process.argv[1]); console.log(JSON.stringify(await readNames(process.argv[2])))`
  const module = join(import.meta.dirname, '..', 'src', 'names.ts')
  const piped = execFileSync(process.execPath, ['--input-type=module', '-e', code, module, at('pipe')], {
    encoding: 'utf8',
    timeout: 120_000,
    killSignal: 'SIGKILL',
  })
  assert.deepEqual(JSON.parse(piped), { failed: 'it is not a file' })
  for (const [path, failed] of [
    [dir, 'it is not a file'],
    [at('dangling'), 'there is no such file'],
    [at('large'), 'it is over 1 MiB'],
  ] as const) {
    assert.deepEqual(await readNames(path), { failed }, path)
  }
})

/** The file is refused for `failed`, and a save says so and leaves its bytes. */
async function kept(path: string, bytes: Buffer, failed: string) {
  writeFileSync(path, bytes)
  assert.deepEqual(await readNames(path), { failed }, String(bytes))
  assert.throws(() => writeLabel(path, 'codex/1', 'New'), { message: `the names file is refused: ${failed}` }, String(bytes))
  assert.deepEqual(readFileSync(path), bytes)
}

test('a file that is not UTF-8 or has a key that stands twice is refused, and a save leaves its bytes', async (t) => {
  const path = join(directory(t), 'names.json')
  // 0xE9 is "é" in Latin-1.
  await kept(path, Buffer.from('{"codex/1": {"email": "ren\xe9@example.com"}}', 'latin1'), 'it is not UTF-8')
  for (const text of [
    '{"codex/1": {"email": "a@example.com"}, "codex/1": {}}',
    '{"codex/1": {"email": "a@example.com", "email": "b@example.com"}}',
    '{"codex/1": {"resets": [{"name": "a", "name": "b"}]}}',
    // The same key, written another way.
    '{"codex/1": {}, "codex\\u002f1": {}}',
  ])
    await kept(path, Buffer.from(text), 'a key stands twice in it')
  // Quotes and colons inside a text are no key.
  writeFileSync(path, JSON.stringify({ 'codex/1': { email: 'a "b": "c" \\' } }))
  assert.ok('result' in (await readNames(path)))
})

test('a save that would make the file over 1 MiB is refused and writes nothing', (t) => {
  const path = join(directory(t), 'names.json')
  const text = (length: number) => JSON.stringify({ 'codex/1': { email: 'x'.repeat(length) } })
  const before = text(1024 * 1024 - text(0).length)
  writeFileSync(path, before)
  assert.throws(() => writeLabel(path, 'codex/1', 'New'), { message: 'the file would be over 1 MiB' })
  assert.equal(readFileSync(path, 'utf8'), before)
})

test('a save is refused when the file was edited, made or removed by hand since the save read it, and the edit stays', (t) => {
  const dir = directory(t)
  const path = join(dir, 'names.json')
  // The hand edit comes when the new copy is written and has not yet taken the place of the file.
  let edit = () => {}
  const { fsyncSync } = fs
  t.mock.method(fs, 'fsyncSync', (file: number) => {
    fsyncSync(file)
    edit()
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  const byHand = '{"codex/1": {"email": "hand@example.com"}}'
  const now = () => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)
  for (const [before, after] of [
    ['{}', byHand],
    [undefined, byHand],
    ['{}', undefined],
    ['{}', '{"half'],
  ]) {
    const put = (text: string | undefined) => (text === undefined ? rmSync(path, { force: true }) : writeFileSync(path, text))
    put(before)
    edit = () => put(after)
    assert.throws(
      () => writeLabel(path, 'codex/1', 'New'),
      { message: 'the names file was changed by somebody else during this save: save once more' },
      `${before}, then ${after}`,
    )
    assert.equal(now(), after)
    assert.deepEqual(readdirSync(dir), after === undefined ? [] : ['names.json'])
  }
})
