import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeBin, satisfies } from '../src/index.ts'

test('satisfies reads the ranges a repository writes', () => {
  const yes: [string, string][] = [
    ['24.9.0', '>=24.9.0'],
    ['v24.9.1', '>=24.9'],
    ['22.1.0', '^22'],
    ['22.9.9', '^22.1.0'],
    ['0.2.5', '^0.2.3'],
    ['20.1.0', '~20.1.0'],
    ['20.1.9', '~20.1'],
    ['18.0.0', '18.x || >=22'],
    ['22.0.0', '18.x || >=22'],
    ['20.5.0', '20.*'],
    ['20.5.0', '*'],
    ['20.5.0', ''],
    ['20.5.0', 'x'],
    ['16.4.0', '16'],
    ['18.2.0', '18.0.0 - 18.9.9'],
    ['24.9.0', '>= 24.9.0 < 25'],
    ['25.0.0-rc.1', '>=25.0.0-beta.1'],
    ['24.9.0', '>=24 <25 || ^26'],
  ]
  for (const [v, r] of yes) assert.ok(satisfies(v, r), `${v} satisfies ${r}`)
  const no: [string, string][] = [
    ['24.8.9', '>=24.9.0'],
    ['23.0.0', '^22'],
    ['0.3.0', '^0.2.3'],
    ['20.2.0', '~20.1.0'],
    ['19.0.0', '18.x || >=22'],
    ['21.0.0', '20.*'],
    ['17.0.0', '16'],
    ['25.0.0-rc.1', '>=24'],
    ['18.10.0', '18.0.0 - 18.9.9'],
    ['25.0.0', '>=24 <25'],
    ['24.9.0', 'garbage'],
    ['not-a-version', '*'],
  ]
  for (const [v, r] of no) assert.ok(!satisfies(v, r), `${v} does not satisfy ${r}`)
})

test("nodeBin takes this process's Node when it satisfies, else the newest installed one that does, wherever it was found", () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-bin-'))
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ engines: { node: '>=1' } }))
    assert.ok(nodeBin(dir, () => []))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ engines: { node: '^999 || ^998.1' } }))
    const installed = [
      { version: '998.0.0', bin: '/a' },
      { version: '999.1.0', bin: '/path/bin' },
      { version: '999.0.5', bin: '/old' },
      { version: '10.0.0', bin: '/x' },
    ]
    assert.equal(
      nodeBin(dir, () => installed),
      '/path/bin',
    )
    assert.throws(() => nodeBin(dir, () => [{ version: '10.0.0', bin: '/x' }]), /no installed Node satisfies engines\.node \^999 \|\| \^998\.1/)
    writeFileSync(join(dir, 'package.json'), '{}')
    assert.equal(
      nodeBin(dir, () => installed),
      undefined,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
