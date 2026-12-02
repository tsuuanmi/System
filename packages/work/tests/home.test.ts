import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dshHomeFromEnv, installDir } from '../src/home.ts'

test('the DSH home is DSH_HOME, and ~/.dsh when it is unset or empty', () => {
  assert.equal(dshHomeFromEnv({ DSH_HOME: '/data/dsh' }), '/data/dsh')
  assert.equal(dshHomeFromEnv({}), join(homedir(), '.dsh'))
  assert.equal(dshHomeFromEnv({ DSH_HOME: '' }), join(homedir(), '.dsh'))
})

test('the install directory is SYSTEM_INSTALL, and ~/.system when it is unset or empty', () => {
  assert.equal(installDir({ SYSTEM_INSTALL: '/opt/system' }), '/opt/system')
  assert.equal(installDir({}), join(homedir(), '.system'))
  assert.equal(installDir({ SYSTEM_INSTALL: '' }), join(homedir(), '.system'))
})

test('both default to the process environment', () => {
  assert.equal(dshHomeFromEnv(), dshHomeFromEnv(process.env))
  assert.equal(installDir(), installDir(process.env))
})
