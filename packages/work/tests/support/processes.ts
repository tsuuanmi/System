import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

/** A private /proc makes process settlement tests independent of unreadable desktop agents of the same user. */
export async function isolatedProcesses(file: string, name: string): Promise<boolean> {
  if (process.env.SYSTEM_TEST_PROC === file) return false
  const { NODE_TEST_CONTEXT: _test, ...env } = process.env
  const child = spawn('bwrap', ['--die-with-parent', '--bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', process.execPath, '--test', '--test-force-exit', '--test-name-pattern', `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, file], {
    env: { ...env, SYSTEM_TEST_PROC: file }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', text => { output += text })
  child.stderr.on('data', text => { output += text })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, output)
  assert.match(output, /pass 1/, 'the isolated test actually ran')
  return true
}
