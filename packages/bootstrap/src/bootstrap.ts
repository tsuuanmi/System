/**
 * `system bootstrap check --repo <path>` (Item bs-2): whether a repository is ready for System, read from git only.
 * It needs no Host and writes nothing, not even to the working tree; the one thing it runs, `scripts/docs.py check`,
 * runs in a temporary worktree of dev.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Command } from 'commander'
import { parse as parseYaml } from 'yaml'
import { addWorktree, git, listTree, readAt, removeWorktree, resolve, toplevel } from '@system/git'
import { branchRef, CHECKS_FILE, CLOCKS, itemSchema, parseChecksFile, parseStatus, repositoryConfig } from '@system/work/contract'

interface BootstrapResult {
  name: string
  /** Absent when the item passes. */
  problem?: string
}

const GITHUB = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?|[^@/\s:]+@)github\.com[:/]/i
/** A glob that reaches only documentation: `*.md` (any depth) and `docs/**`. */
const DOCS_ONLY = /^(?:docs\/.*|(?:\*\*\/)?[^/]*\.md)$/

const ITEMS_DIR = '.system/items/'

const message = (error: unknown): string => (error as Error).message

/** Run every check on the repository that contains `path`, in the order of the items. */
export async function bootstrapCheck(path: string, options: { docsBackstopMs?: number } = {}): Promise<BootstrapResult[]> {
  const top = await toplevel(path)
  const results: BootstrapResult[] = []
  const item = async (name: string, check: () => Promise<string | undefined>): Promise<string | undefined> => {
    const problem = await check().catch((error: unknown) => message(error))
    results.push(problem === undefined ? { name } : { name, problem })
    return problem
  }

  const { integrationBranch, remote, batchPrefix } = await repositoryConfig(top)
  await item('origin', async () => {
    const url = (await git(top, ['remote', 'get-url', remote]).catch(() => '')).trim()
    if (!url) return `the repository has no remote named ${remote}`
    return GITHUB.test(url) ? undefined : `${remote} is ${url}, which is not on github.com`
  })

  // Read as `status` reads: the remote's integration branch (origin/dev by default), else the local one.
  const ref = await branchRef(top, integrationBranch, remote)
  await item('dev', async () => (ref ? undefined : `no ${integrationBranch} branch and no ${remote}/${integrationBranch}`))
  const show = async (file: string): Promise<string | undefined> => (ref ? readAt(top, ref, file) : undefined)
  const missing = (file: string): string =>
    ref ? `no ${file} on ${ref.replace(/^refs\/(heads|remotes)\//, '')}` : `no ${integrationBranch} branch to read it from`

  let checks: { name: string; paths?: string[] }[] | undefined
  await item('checks', async () => {
    const text = await show(CHECKS_FILE)
    if (text === undefined) return missing(CHECKS_FILE)
    const parsed = parseChecksFile(text)
    if ('problem' in parsed) return `${CHECKS_FILE} is invalid: ${parsed.problem}`
    checks = parsed.checks
    return undefined
  })

  await item('guard', async () => {
    if (!checks) return `no valid ${CHECKS_FILE} to judge`
    return checks.some((c) => !c.paths || c.paths.some((glob) => !DOCS_ONLY.test(glob)))
      ? undefined
      : 'every check is limited to documentation paths: a code change would pass with no check run'
  })

  await item('status', async () => {
    // `.system/items/` is there when it holds any file: once every Item is done and pruned it keeps only `.gitkeep`, an empty Item list.
    const inItems = ref ? (await listTree(top, ref)).filter((f) => f.path.startsWith(ITEMS_DIR)) : []
    const itemFiles = inItems.filter((f) => f.path.endsWith('.yaml'))
    if (inItems.length) {
      for (const file of itemFiles) {
        const parsed = itemSchema.safeParse(parseYaml((await show(file.path)) ?? ''))
        if (!parsed.success) return `${file.path}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'item'}: ${i.message}`).join('; ')}`
        if (file.path !== `${ITEMS_DIR}${parsed.data.id}.yaml`) return `${file.path}: file name does not match id ${parsed.data.id}`
      }
      return undefined
    }
    // N-1: a repository still on STATUS.md passes; the release after the one that ships itemf-10 removes this path.
    const text = await show('STATUS.md')
    if (text === undefined) return missing(`${ITEMS_DIR} or STATUS.md`)
    try {
      parseStatus(text, { strict: true, batchPrefix })
      return undefined
    } catch (error) {
      return message(error)
    }
  })

  // N-1: DNA still keeps its docs checker at tools/docs.py (the layout before a4b63077 moved System's own to scripts/). Remove this fallback in the first System release made after DNA's tools/ has moved to scripts/ (DNA has no Item for that move yet; look for it in DNA's STATUS.md before each release).
  let script: string | undefined
  for (const file of ref ? ['scripts/docs.py', 'tools/docs.py'] : []) {
    if ((await readAt(top, ref!, file)) !== undefined) {
      script = file
      break
    }
  }
  await item('docs', async () => (script ? docsCheck(top, ref!, script, options.docsBackstopMs ?? CLOCKS.docsCheckBackstopMs) : undefined))
  return results
}

/** `python3 <script> check` (the repository's `docs.py`) in a temporary worktree of `ref`; the problem is the end of its output. */
async function docsCheck(top: string, ref: string, script: string, backstopMs: number): Promise<string | undefined> {
  const scratch = mkdtempSync(join(tmpdir(), 'system-bootstrap-'))
  const worktree = join(scratch, 'tree')
  try {
    const commit = await resolve(top, ref)
    if (!commit) throw new Error(`${ref} names no commit`)
    await addWorktree(top, worktree, commit)
    await promisify(execFile)('python3', [script, 'check'], {
      cwd: worktree,
      timeout: backstopMs,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '/' },
    })
    return undefined
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string; killed?: boolean }
    if (e.code === 'ENOENT') return 'python3 is not installed'
    if (e.killed) return `python3 ${script} check took longer than ${backstopMs / 1000} s`
    const tail = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').slice(-8).join(' | ')
    return `python3 ${script} check failed${tail ? `: ${tail}` : `: ${e.message}`}`
  } finally {
    await removeWorktree(top, worktree)
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** One line per item: `name: ok` or `name: fail: reason`. */
export function formatBootstrap(results: BootstrapResult[]): string {
  return results.map((r) => `${r.name}: ${r.problem === undefined ? 'ok' : `fail: ${r.problem.replace(/\s*\n\s*/g, ' ')}`}\n`).join('')
}

/** `system bootstrap ...`: the exit code is 1 when any item fails. */
export async function bootstrapMain(args: string[], out: (text: string) => void): Promise<number> {
  let run: (() => Promise<number>) | undefined
  const program = new Command('system').exitOverride()
  const bootstrap = program.command('bootstrap').description('check that a repository is ready for System')
  bootstrap
    .command('check')
    .description(
      'read-only: origin on github.com, dev branch, checks file, false-green guard, Item files (STATUS.md before itemf-10), docs check; one line per item, non-zero exit if any fails',
    )
    .option('--repo <path>', 'a git repository', '.')
    .action((options: { repo: string }) => {
      run = async () => {
        const results = await bootstrapCheck(options.repo)
        out(formatBootstrap(results))
        return results.every((r) => r.problem === undefined) ? 0 : 1
      }
    })
  bootstrap
    .command('plan')
    .description(
      "read-only: print the file plan, the check results, a draft .system/checks.yaml from the repository's workflows and the commands to run; writes nothing",
    )
    .option('--repo <path>', 'a git repository', '.')
    .action((options: { repo: string }) => {
      run = async () => {
        const { bootstrapPlan } = await import('./bootstrap-plan.ts')
        out((await bootstrapPlan(options.repo)).text)
        return 0
      }
    })
  program.parse(args, { from: 'user' })
  return run ? run() : 0
}
