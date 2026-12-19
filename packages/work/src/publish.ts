/** The first external Effect: git pushes and GitHub CLI calls, outside the record-writing lane. */
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { git, GitError, snapshot } from '@system/git'
import type { WorkView } from '@system/api'
import type { WorkState } from './record.ts'
import type { Task } from './task.ts'

const run = promisify(execFile)
const fields = 'number,url,state,isDraft,baseRefName,headRefName,headRefOid'
const prSchema = z.object({ number: z.number().int().positive(), url: z.string().url(), state: z.enum(['OPEN', 'CLOSED', 'MERGED']), isDraft: z.boolean(), baseRefName: z.string(), headRefName: z.string(), headRefOid: z.string().regex(/^[0-9a-f]{40}$/), comments: z.array(z.object({ body: z.string(), url: z.string() })).optional() })
type PullRequest = z.infer<typeof prSchema>
type Outcome = NonNullable<WorkView['publication']>['attempts'][number]
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

async function gh(args: string[]): Promise<string> {
  try {
    return (await run('gh', ['pr', ...args], { env: { ...process.env, GH_PROMPT_DISABLED: '1' }, timeout: 20_000, maxBuffer: 4 * 1024 * 1024 })).stdout.trim()
  } catch (error) {
    const failure = error as Error & { code?: string | number; stderr?: string }
    throw new Error(failure.code === 'ENOENT' ? 'gh is not installed' : (failure.stderr || failure.message).trim())
  }
}

/** Keep the Host's transport/login environment, excluding inherited repository selectors. */
function remoteGit(repository: string, args: string[]): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => value !== undefined && (!key.startsWith('GIT_') || ['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_SSL_CAINFO'].includes(key)))) as Record<string, string>
  return git(repository, args, env, { timeoutMs: 60_000 })
}

export async function repairHead(repository: string, remote: string, branch: string) {
  await remoteGit(repository, ['fetch', '--no-tags', '--', remote, `refs/heads/${branch}`])
  return snapshot(repository, 'FETCH_HEAD')
}

/** Read the named remote, never infer a GitHub repository from the working directory. */
export async function destinationRepository(repository: string, destination: { remote: string }): Promise<string> {
  // Read the configured URL before git's insteadOf rewriting (also permits a local transport in tests).
  const url = (await git(repository, ['config', '--get', `remote.${destination.remote}.url`])).trim()
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)\/?$/.exec(url)
  if (!match) throw new Error(`remote ${destination.remote} has no supported GitHub repository URL`)
  return `${match[1]}/${match[2]!.replace(/\.git$/, '')}`
}

export async function findPullRequest(repository: string, branch: string, base: string): Promise<PullRequest | undefined> {
  const prs = z.array(prSchema).parse(JSON.parse(await gh(['list', '--repo', repository, '--head', branch, '--state', 'all', '--json', fields])))
  if (prs.length > 1) throw new Error(`more than one pull request has head ${branch}; publishing stopped`)
  const pr = prs[0]
  if (pr && pr.headRefName !== branch) throw new Error(`the git host returned another head for ${branch}`)
  if (pr && pr.baseRefName !== base) throw new Error(`pull request ${pr.url} targets base ${pr.baseRefName}, not recorded base ${base}`)
  return pr
}

export async function readPullRequest(repository: string, number: number, comments = false): Promise<PullRequest> {
  return prSchema.parse(JSON.parse(await gh(['view', String(number), '--repo', repository, '--json', `${fields},mergedAt,closed${comments ? ",comments" : ""}`])))
}

async function withBody<T>(body: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'system-publication-'))
  try {
    const file = join(dir, 'body.md')
    writeFileSync(file, body, { mode: 0o600 })
    return await use(file)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

/** Task and evidence only. Prompts supply the working-directory mapping, never their Memory. */
export function publicationBody({ view, admitted }: WorkState, task: Task, prompts: string[]): string {
  const evidence = {
    work: view.id, workflow: view.workflow, tier: view.tier ?? 'standard', base: view.base?.commit,
    task, workers: view.steps.filter(step => step.kind === 'worker').map(step => ({ step: step.id, attempts: step.attempts.map(attempt => ({ worker: attempt.worker, report: attempt.report, summary: attempt.summary, usage: attempt.usage })) })),
    check: view.check,
  }
  const roots = [admitted.repository, ...prompts.map(prompt => /^Your working directory is (.+)\.$/m.exec(prompt)?.[1])].filter((root): root is string => Boolean(root)).sort((a, b) => b.length - a.length)
  const text = JSON.stringify(evidence, (_key, value: unknown) => {
    if (typeof value !== 'string') return value
    for (const root of roots) value = (value as string).replaceAll(`${root}${sep}`, '').replaceAll(root, '.')
    // Other machine paths have no repository meaning; URLs remain intact.
    return (value as string).replace(/(^|[\s"'`(=:\[])\/(?!\/)[^\s"'`<>\)\],}]+/gm, '$1[path outside repository]')
  }, 2)
  return `System Host: Work ${view.id}\n\nTask and evidence (Worker statements are not Verdicts):\n\n\`\`\`json\n${text}\n\`\`\`\n`
}

export async function publishCandidate(work: WorkState, repository: string, body: string, title: string): Promise<Omit<Outcome, 'at'>> {
  const { view, admitted } = work
  const destination = admitted.destination!
  const branch = admitted.repair?.branch ?? `system/${view.id}`
  let pushed: string | undefined
  let pr: PullRequest | undefined
  try {
    pr = await findPullRequest(repository, branch, destination.base)
    if (pr && pr.state !== 'OPEN') throw new Error(`pull request ${pr.url} is ${pr.state.toLowerCase()}; it will not be replaced`)
    if (!admitted.repair && pr) return { outcome: 'found', number: pr.number, url: pr.url }
    const marker = `System Host: Work ${view.id}\n`
    if (admitted.repair) {
      if (!pr || pr.number !== admitted.repair.number) throw new Error('the repair has no matching open pull request')
      const current = await readPullRequest(repository, pr.number, true)
      if (current.state !== 'OPEN') throw new Error(`pull request ${pr.url} is ${current.state.toLowerCase()}; a new repair is needed`)
      if (current.comments?.some(comment => comment.body.startsWith(marker))) return { outcome: 'found', number: pr.number, url: pr.url }
    }
    try {
      await remoteGit(admitted.repository!, ['push', '--', destination.remote, `${view.candidate!.commit}:refs/heads/${branch}`])
    } catch (error) {
      if (admitted.repair && error instanceof GitError && /rejected|non-fast-forward|fetch first/.test(error.stderr)) throw new Error('the pull request branch moved; the push was refused and a new repair is needed')
      throw error
    }
    pushed = view.candidate!.commit
    if (admitted.repair) {
      await withBody(body, file => gh(['comment', String(pr!.number), '--repo', repository, '--body-file', file]))
      return { outcome: 'found', commit: pushed, number: pr!.number, url: pr!.url }
    }
    await withBody(body, file => gh(['create', '--repo', repository, '--head', branch, '--base', destination.base, '--draft', '--title', title, '--body-file', file]))
    // Read back the identity. If this answer is lost, the next try finds the same PR before creating anything.
    pr = await findPullRequest(repository, branch, destination.base)
    if (!pr) throw new Error('the git host did not return the created pull request')
    return { outcome: 'opened', commit: pushed, number: pr.number, url: pr.url }
  } catch (error) {
    return { outcome: 'failed', reason: message(error), ...(pushed ? { commit: pushed } : {}), ...(pr ? { number: pr.number, url: pr.url } : {}) }
  }
}
