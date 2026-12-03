/**
 * The configuration-schema tests (packages/testing/tests/config-schema*.test.ts) load the Config of these packages' sources, so a change to any of
 * them must select `@system/testing` in the `unit` check (scripts/affected.ts): `@system/testing` lists them in its package.json, which is where the selection reads them.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { affected, packages } from '../affected.ts'

const LOADED = ['artifacts', 'work', 'effects', 'verifiers', 'runtime-cli', 'runtime-web', 'cli', 'host-protocol', 'install']

for (const dir of LOADED) {
  test(`a change to packages/${dir}/src selects the tests of @system/testing`, () => {
    const selection = affected(packages(), [`packages/${dir}/src/index.ts`], [], ['tests'])
    assert.equal(selection.all, false)
    assert.ok(selection.all === false && selection.dirs.includes('testing'), JSON.stringify(selection))
  })
}

// host-upgrade.test.ts runs the install's supervisor (packages/install/bin) over the Host's source.
test('a change to packages/install/bin selects the tests of @system/testing', () => {
  const selection = affected(packages(), ['packages/install/bin/service.mjs'], [], ['tests'])
  assert.equal(selection.all, false)
  assert.ok(selection.all === false && selection.dirs.includes('testing'), JSON.stringify(selection))
})
