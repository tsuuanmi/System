import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { git } from '@system/git'
import { remoteUrl } from '../src/remote-url.ts'

const root = mkdtempSync(join(tmpdir(), 'system-remote-url-'))
after(() => rmSync(root, { recursive: true, force: true }))

async function repository(remote: string | undefined): Promise<string> {
  const dir = mkdtempSync(join(root, 'r-'))
  await git(dir, ['init', '-q', '-b', 'dev'])
  await git(dir, ['remote', 'add', 'origin', 'https://example.test/origin.git'])
  await git(dir, ['remote', 'add', 'upstream', 'https://example.test/upstream.git'])
  if (remote) {
    mkdirSync(join(dir, '.system'))
    writeFileSync(join(dir, '.system', 'repository.yaml'), `remote: ${remote}\n`)
    await git(dir, ['add', '.'])
  }
  await git(dir, ['commit', '-q', '--allow-empty', '-m', 'c'])
  return dir
}

test('remoteUrl is the url of the remote the repository names, origin by default', async () => {
  assert.equal(await remoteUrl(await repository('upstream')), 'https://example.test/upstream.git')
  assert.equal(await remoteUrl(await repository(undefined)), 'https://example.test/origin.git')
})
