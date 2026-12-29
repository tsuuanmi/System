/** A bare repository as GitHub holds one: commits are made in it without a checkout. Used by the tests and by the stand-in `gh`. */
import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const identity = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' }

export function git(remote: string, args: string[], input: string | Buffer = '', env: Record<string, string> = {}): string {
  return execFileSync('git', ['--git-dir', remote, ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: 'pipe',
    env: { ...process.env, ...identity, ...env },
  })
}

/** As `git`, for the process of a test: it goes on answering the command under test while git runs. */
export function gitAsync(remote: string, args: string[], input: string | Buffer = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['--git-dir', remote, ...args],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000, env: { ...process.env, ...identity } },
      (error, out) => (error ? reject(error) : resolve(out)),
    )
    // A git that ended early closes its input; how it ended tells why.
    child.stdin!.on('error', () => {})
    child.stdin!.end(input)
  })
}

/** The tree `base` with these files written over it, less those that are `undefined`. */
export function treeOn(remote: string, base: string | undefined, files: Record<string, string | Buffer | undefined>): string {
  const env = { GIT_INDEX_FILE: join(remote, `index-${randomUUID()}`) }
  if (base) git(remote, ['read-tree', base], '', env)
  for (const [path, text] of Object.entries(files)) {
    if (text === undefined) {
      // Mode 0 takes a path out, and needs no work tree.
      git(remote, ['update-index', '--index-info'], `0 ${'0'.repeat(40)}\t${path}\n`, env)
      continue
    }
    const blob = git(remote, ['hash-object', '-w', '--stdin'], text).trim()
    git(remote, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], '', env)
  }
  return git(remote, ['write-tree'], '', env).trim()
}

export const commitTree = (remote: string, tree: string, parents: string[], message: string): string =>
  git(remote, ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent])], message).trim()

export function tipOf(remote: string, branch: string): string | undefined {
  try {
    return git(remote, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).trim()
  } catch {
    return undefined
  }
}
