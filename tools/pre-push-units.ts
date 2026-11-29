/**
 * Item ckt-4: prints the `unit-<package>` checks tools/hooks/pre-push runs, one `name<TAB>run` per line: those of .system/checks.yaml
 * (ckt-9's generated block is the one source) whose `paths` select a file changed between `origin/dev` and the pushed commit (the rule of the checks step); every unit check when `origin/dev` is missing. Usage: node tools/pre-push-units.ts <pushed-commit>
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { matchesGlob } from 'node:path'

// `yaml` is a dependency of @system/verifiers only; the checks step's `selected` (packages/verifiers/src/checks.ts) needs the built workspace, a hook cannot rely on.
const { parse } = createRequire(import.meta.dirname + '/../packages/verifiers/package.json')('yaml') as { parse: (text: string) => { checks?: { name: string; run: string; paths?: string[] }[] } }
/** The `paths` rule of the checks step: read in order, `!` excludes, the last pattern matching a file decides. */
const included = (paths: string[], file: string) => paths.reduce((in_, glob) => glob.startsWith('!') ? (matchesGlob(file, glob.slice(1)) ? false : in_) : (matchesGlob(file, glob) ? true : in_), false)

const FILE = '.system/checks.yaml'
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

const pushed = process.argv[2] ?? 'HEAD'
if (existsSync(FILE)) {
  let touched: string[] | undefined
  try {
    touched = git('diff', '--name-only', 'origin/dev', pushed).split('\n').filter(Boolean)
  } catch {
    touched = undefined // no origin/dev: every unit check
  }
  for (const check of parse(readFileSync(FILE, 'utf8')).checks ?? []) {
    if (!/^unit-/.test(check.name)) continue
    if (touched && check.paths && !touched.some((file) => included(check.paths!, file))) continue
    console.log(`${check.name}\t${check.run.replace(/\n/g, ' ')}`)
  }
}
