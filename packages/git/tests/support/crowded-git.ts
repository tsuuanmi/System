import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { TestContext } from 'node:test'

/**
 * Until the test ends, `git` on the PATH makes certain what is rare otherwise: a `worktree add`, `remove` or `list` that
 * meets another one fails as real git does when a registration goes between its look at `commondir` and its read. Each
 * lasts half a second, so that two that do not wait for each other meet. Everything else is real git. The clock of
 * `setTimeout` stands, so that on a slow machine no call stops waiting for its turn. The answer tells how many calls have
 * asked for a turn so far.
 */
export function crowdedGit(t: TestContext): () => number {
  const bin = mkdtempSync(join(tmpdir(), 'system-crowded-git-'))
  const path = process.env.PATH
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh
PATH="\${PATH#*:}"
case " $* " in *' rev-parse --git-common-dir '*) echo >> '${bin}/asked' ;; esac
case " $* " in *' worktree add '*|*' worktree remove '*|*' worktree list '*) ;; *) exec git "$@" ;; esac
mkdir '${bin}/busy' 2>/dev/null || { echo 'fatal: failed to read .git/worktrees/work/commondir: No such file or directory' >&2; exit 128; }
sleep 0.5
git "$@"
code=$?
rmdir '${bin}/busy'
exit $code
`,
    { mode: 0o755 },
  )
  t.mock.timers.enable({ apis: ['setTimeout'] })
  process.env.PATH = `${bin}${delimiter}${path}`
  t.after(() => {
    process.env.PATH = path
    rmSync(bin, { recursive: true, force: true })
  })
  return () => (existsSync(join(bin, 'asked')) ? statSync(join(bin, 'asked')).size : 0)
}
