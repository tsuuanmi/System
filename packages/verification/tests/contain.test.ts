import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { containRules, toolchainRoots } from '../src/contain.ts'
import { allows } from './support/index.ts'

test('a PATH entry under a hidden root is readable again: a bin directory with the lib and libexec beside it and nothing else there, others as they are', (t) => {
  // Resolved, because the temporary directory of macOS is behind a link and the paths would come back in both forms.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-contain-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['node/bin', 'node/lib', 'node/libexec', 'node/etc', 'tools', 'bin', 'lib']) mkdirSync(join(root, dir), { recursive: true })
  symlinkSync(join(root, 'node', 'bin'), join(root, 'link'))
  const node = ['bin', 'lib', 'libexec'].map((name) => join(root, 'node', name))
  const path = [node[0], join(root, 'tools'), join(root, 'bin'), '/usr/bin', join(root, 'missing'), '', 'relative'].join(':')
  assert.deepEqual(toolchainRoots(path, [root]), [...node, join(root, 'tools'), join(root, 'bin')], 'a bin directly in a hidden root comes back alone')
  assert.deepEqual(toolchainRoots(join(root, 'link'), [root]), [join(root, 'link'), ...node], 'a symlinked entry comes back under both its names')
  assert.deepEqual(toolchainRoots(path, ['/nonexistent-root']), [])
})

test('the profile of macOS follows the policy by real paths: hidden paths are refused, what is opened again is read, only writable paths are written, and the network is as the policy says', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-rules-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const at = (...parts: string[]) => join(root, ...parts)
  // A quote and a backslash, which would end or change a name in the profile.
  const odd = 'a "b" \\c'
  for (const dir of ['home/node/bin', 'home/tools/login', 'home/scratch', 'home-2', odd, 'cache', 'spool']) mkdirSync(at(dir), { recursive: true })
  symlinkSync(at('home', 'node'), at('home', 'link'))
  symlinkSync('alias/link', at('jump'))
  symlinkSync(at('home-2'), at('via'))
  mkdirSync(at('cache', 'deep'))
  symlinkSync(at('cache', 'deep'), at('home-2', 'deep'))
  // From a link to a directory elsewhere, `..` is the directory that holds that one.
  symlinkSync('deep/../unmade', at('home-2', 'dangling'))
  symlinkSync(at('home'), at('alias'))
  writeFileSync(at('home', 'secret'), 'x')
  const server = createServer().listen(at('home', 'socket'))
  await once(server, 'listening')
  t.after(() => server.close())
  const policy = {
    hidden: [at('alias'), at('home', 'tools', 'login'), at(odd), at('later'), at('via', 'gone'), `${at('via', 'dangling')}/`],
    readable: [`${at('jump')}/../node/bin`, at('home', 'tools'), at('home', 'socket')],
    writable: [at('home', 'scratch'), at('spool')],
    network: true,
    cwd: '/',
  }
  const rules = `(version 1)(allow default)${containRules(policy)}`
  const reads = (path: string) => allows(rules, 'file-read-data', path)
  const writes = (path: string) => allows(rules, 'file-write-create', path)
  const connects = (path: string, text = rules) => allows(text, 'network-outbound', path, true)

  for (const path of [
    at('home'),
    at('home', 'secret'),
    at('home', 'node', 'other'),
    at(odd, 'f'),
    at('later', 'f'),
    at('home-2', 'gone', 'f'),
    at('cache', 'unmade', 'f'),
  ])
    assert.equal(reads(path), false, `${path} is hidden`)
  assert.equal(allows(rules, 'process-exec', at('home', 'secret')), false, 'a hidden program is not run')
  assert.equal(reads(at('home', 'tools', 'login', 'auth.json')), false, 'a hidden path in a directory that is opened again stays hidden')
  for (const path of [at('home', 'node', 'bin', 'node'), at('home', 'tools', 'x'), at('home', 'scratch', 'f'), at('home-2', 'f'), '/usr/lib/x'])
    assert.equal(reads(path), true, `${path} is read`)
  assert.equal(allows(rules, 'process-exec', at('home', 'node', 'bin', 'node')), true)
  // Without it no program finds the real path of what is opened again. It lists nothing.
  for (const path of [at('home'), at('home', 'link'), at('home', 'node')])
    assert.equal(allows(rules, 'file-read-metadata', path), true, `${path} is on the way`)
  assert.equal(allows(rules, 'file-read-metadata', at('home', 'secret')), false)

  for (const path of [at('home', 'scratch', 'f'), at('spool', 'f'), '/dev/null']) assert.equal(writes(path), true, `${path} is written`)
  for (const path of ['/usr/local/f', '/private/etc/f', '/dev/ttys001', at('home', 'f'), at('home', 'tools', 'f'), at('home-2', 'f')])
    assert.equal(writes(path), false, `${path} is not written`)
  // A second name in the scratch directory would open the file to reads or writes there.
  for (const path of [at('home', 'secret'), at('home', 'tools', 'x'), at('home-2', 'f')]) assert.equal(allows(rules, 'file-link', path), false)
  assert.equal(allows(rules, 'file-link', at('home', 'scratch', 'f')), true)

  assert.equal(allows(rules, 'network-outbound', '*:443'), true)
  assert.deepEqual(
    [at('home', 'socket'), at('home', 'scratch', 's'), '/private/var/run/mDNSResponder', '/private/var/run/docker.sock', at('home-2', 's')].map((path) =>
      connects(path),
    ),
    [true, true, true, false, false],
  )
  const closed = `(version 1)(allow default)${containRules({ ...policy, network: false })}`
  assert.deepEqual(
    ['network-outbound', 'network-bind', 'network-inbound'].map((one) => allows(closed, one, '*:443')),
    [false, false, false],
  )
  assert.deepEqual(
    [at('home', 'scratch', 's'), '/private/var/run/mDNSResponder'].map((path) => connects(path, closed)),
    [true, false],
    'a socket of its own is no network',
  )
  assert.deepEqual(
    ['network-bind', 'network-inbound'].map((one) => allows(closed, one, at('home', 'scratch', 's'), true)),
    [true, true],
  )
  // What would have another program act for the Check.
  for (const operation of ['lsopen', 'appleevent-send', 'mach-priv-task-port']) assert.equal(allows(rules, operation, ''), false)

  assert.throws(
    () => containRules({ ...policy, writable: [at('missing')] }),
    (error: Error) => error.message.startsWith('containment is not available: ') && error.message.includes(at('missing')),
  )
  // Who writes a directory renames what is in it, and no rule names the new path.
  assert.throws(
    () => containRules({ ...policy, writable: [at('home', 'tools')] }),
    (error: Error) => error.message.startsWith('containment is not available: ') && error.message.includes(at('home', 'tools', 'login')),
  )
  for (const opened of [
    { writable: [at('home', 'tools'), at('home', 'tools', 'login')] },
    { writable: [at('home', 'tools')], readable: [at('home', 'tools', 'login')] },
  ]) {
    assert.doesNotThrow(() => containRules({ ...policy, ...opened }), 'one named both ways is open')
  }
})
