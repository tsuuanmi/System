/**
 * `git.publish` for GitHub (ADR-0004 decisions 10-11, ADR-0008): push the exact
 * verified commit to `system/<work>` on the subject repository's remote, and
 * open one draft pull request for that branch. It merges only with
 * `merge: true`, and only when the base branch is in `mergeInto`.
 *
 * - A pull request is the branch's only when it targets `base`; an open one aimed
 *   at another base makes apply `failed` (never merged, never retargeted).
 * - apply is idempotent per Work: a branch already at the commit is not
 *   pushed again, and an open pull request for the branch is reused.
 * - The branch moves only from a commit System published (pinned under
 *   `refs/system/artifacts/`), with a lease on the commit just read; any
 *   other commit there is refused.
 * - merge (PROP-0007 decision 6, the merge queue): one change at a time per
 *   base. A change that holds the base's tip goes in as it is; any other is
 *   merged with the tip (`git merge-tree`; a conflict fails, naming the files)
 *   and the merge commit is checked with the required checks' pinned criteria.
 *   A conflict or a failing check returns `rejected: 'conflict' | 'merge-check'` and
 *   `detail.base`, the git-tree Artifact of the tip, so a Workflow's `retry.onFail`
 *   can reopen the change on it (sc-7); no other failure sets `rejected`.
 *   The base then moves to exactly that commit with a lease on the tip it was
 *   checked on (bors' "not rocket science" rule); if the base moved meanwhile,
 *   the change is merged and checked again on the new tip. The pull request is
 *   opened ready, for the record; GitHub's merge endpoint is not used.
 * - After a merge is observed (apply, or reconcile finding the base holds the change) the branch
 *   `system/<work>` is deleted on the remote, best effort: `detail.branchDeleted` is `'true'` (also
 *   when it was already gone) or `'false'` with `branchDeleteReason`; the outcome never changes.
 *   Without a merge, or when the merge is refused, the branch stays.
 * - reconcile only reads the remote (but for that deletion): `applied` when the branch holds the commit
 *   and its pull request is open (and ready, if asked) or, with `merge`, when the
 *   base holds the change; `absent` otherwise; `unknown` when it cannot be read.
 * - Build and cache output is never published (fl-8, Escaped defect 1): before any push,
 *   the files the change adds to its base are listed; one under `__pycache__/` or
 *   `node_modules/`, a `*.pyc` or `.DS_Store`, or one the base's own .gitignore ignores,
 *   fails the change as `rejected: 'build-output'` naming the files, with no `detail.base`.
 *   The Worker's step that lists the publish step in `retry.onFail` is reopened with the reason.
 * - ADR-0043: GitHub is the forge only when `repository` is set or the remote is on github.com. Any other remote
 *   (GitLab, Bitbucket, a file:// remote) has no forge: the branch is pushed and the merge queue merges as above, but no
 *   pull request is opened or read, `ready` marks nothing, reconcile reads the branch (or the base) alone, the outcome's
 *   detail carries `forge: 'none'` in place of `pullRequest`, and the GitHub token is never sent.
 * - The token reaches git through `GIT_CONFIG_*` environment variables, never
 *   its arguments, and the API through the Authorization header.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Artifacts } from '@system/artifacts/contract'
import { git as runGit, GitError, isAncestor, listTree, mergeTree, readAt, resolve } from '@system/git'
import {
  batchPattern,
  BATCH_SHAPE,
  CHECKS_FILE,
  CLOCKS,
  disjointChecks,
  GIT_TREE_KIND,
  localRef,
  pin,
  remoteRef,
  repositoryConfig,
  type EffectPort,
} from '@system/work/contract'
import type { EffectIntent, EffectOutcome, FailureFields, GitTreeContent, Reconciled } from '@system/work'
import { gatedFiles, gatesOf } from './gates.ts'

/** What the merge queue's re-check says of a merge commit: `pass` merges, `hold` waits for an operator's Approval of that commit, anything else is refused. `verdicts` are the stored verdict Artifacts. */
export interface MergeCheck {
  verdict: 'pass' | 'hold' | 'fail' | 'error' | 'inconclusive'
  reason: string
  evidence: string[]
  verdicts?: string[]
  /** Why the check failed, as fields (the failed check and first failing test); the publish's failure carries it. */
  failure?: FailureFields
}

export interface PublishConfig {
  /** The git remote of the subject's repository to push to. */
  remote: string
  /** The branch pull requests target. */
  base: string
  /** The base branches System may merge into (ADR-0008); empty: none. */
  mergeInto: string[]
  apiUrl: string
  /** The backstop of one GitHub API call, in milliseconds: a call that gives no answer in this time is ended (default `CLOCKS.githubApiBackstopMs`). */
  apiBackstopMs?: number
  /** `owner/name`; parsed from a github.com remote URL when absent. */
  repository?: string
}

interface PublishDeps {
  /** The GitHub token System holds; Workers never receive it. */
  token(): Promise<string | undefined>
  git?: typeof runGit
  /** Run the intent's required checks on a merge commit (a stored `git-tree@1`): needed for `merge: true`. */
  check?(subject: string, intent: EffectIntent): Promise<MergeCheck>
}

/** How many times the merge queue follows a base that keeps moving before it gives up. */
const MERGE_ROUNDS = 3

/** Build or cache output by name, whatever any .gitignore says. */
const BUILD_OUTPUT = /(^|\/)(__pycache__|node_modules)\/|\.pyc$|(^|\/)\.DS_Store$/

/** Of `paths`, those the .gitignore files held by `base` ignore (`git check-ignore --no-index`, run over a scratch copy of just those files, so the change's own .gitignore counts for nothing). */
async function ignoredAt(git: typeof runGit, repository: string, base: string, paths: string[]): Promise<string[]> {
  const scratch = mkdtempSync(join(tmpdir(), 'system-ignore-'))
  try {
    await git(scratch, ['init', '--quiet'])
    const files = (await listTree(repository, base)).filter((e) => e.type === 'blob' && (e.path === '.gitignore' || e.path.endsWith('/.gitignore')))
    for (const { path: file } of files) {
      mkdirSync(dirname(join(scratch, file)), { recursive: true })
      writeFileSync(join(scratch, file), (await readAt(repository, base, file))!) // listed by the tree just read, so present
    }
    try {
      return (await git(scratch, ['check-ignore', '--no-index', '-z', '--stdin'], {}, { input: paths.join('\0'), maxBuffer: 64 * 1024 * 1024 }))
        .split('\0')
        .filter(Boolean)
    } catch (error) {
      if (error instanceof GitError && error.exitCode === 1) return error.stdout.split('\0').filter(Boolean)
      throw error
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** Run `run` after every earlier one for the same key has finished: one merge at a time per base. */
const queues = new Map<string, Promise<unknown>>()
function inQueue<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(run, run)
  queues.set(
    key,
    next.catch(() => undefined),
  )
  return next
}

interface Pull {
  number: number
  html_url: string
  node_id: string
  draft: boolean
  base?: { ref: string }
}

class GitHubError extends Error {
  status: number
  body: string
  constructor(message: string, status: number, body: string) {
    super(message)
    this.status = status
    this.body = body
  }
}

/** tr-1: the existing tests the change modified or deleted, each with the Worker's reason; nothing when the Work record holds no list for the subject. */
function changedTestsSection(intent: EffectIntent): string[] {
  const tests = intent.changedTests
  if (!tests) return []
  if (!tests.length) return ['Changed tests: none.', '']
  return ['Changed tests (existing test files this change modified or deleted):', ...tests.map((t) => `- \`${t.path}\` (${t.change}): ${t.reason}`), '']
}

const READY = 'marking the pull request ready for review'

/** ADR-0043: where the pull request is recorded; `none` publishes over git alone. */
type Forge = 'github' | 'none'

/** A remote URL without its user and password, to name it in a record; an scp-like `user@host:path` is kept as it is. */
function withoutUserinfo(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.username = ''
    parsed.password = ''
    return parsed.toString()
  } catch {
    return url
  }
}

export const branchOf = (workId: string) => `system/${workId.replace(/^work:/, '')}`

export function githubPublisher(artifacts: Artifacts, deps: PublishDeps, config: PublishConfig): EffectPort {
  const git = deps.git ?? runGit

  function treeOf(subject: string): GitTreeContent {
    const tree = artifacts.content<GitTreeContent>(subject, GIT_TREE_KIND.kind)
    if (!tree) throw new Error(`${subject} is not a stored git-tree Artifact`)
    return tree
  }

  /** ckt-7: the branch an intent publishes against: its `base` param (a milestone branch) or the configured base. */
  const baseOf = (params: EffectIntent['params']): string => (typeof params.base === 'string' ? params.base : config.base)

  async function target(intent: EffectIntent) {
    const tree = treeOf(intent.subject)
    // ckt-7: a `base` param is a Batch branch of the subject repository (its `.system/repository.yaml` names the prefix).
    if (typeof intent.params.base === 'string') {
      const { batchPrefix } = await repositoryConfig(tree.repository)
      if (!batchPattern(batchPrefix).test(intent.params.base)) throw new Error(`base must be ${batchPrefix}<name>, a Batch branch (ckt-7)`)
    }
    const url = (await git(tree.repository, ['remote', 'get-url', config.remote])).trim()
    // ADR-0043: GitHub is the forge when `repository` is set or the remote is on github.com; any other remote has none.
    const github = config.repository ?? /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url)?.[1]
    const forge: Forge = github ? 'github' : 'none'
    const slug = github ?? withoutUserinfo(url)
    // The token is GitHub's: it never goes to another host.
    const token = forge === 'github' ? await deps.token() : undefined
    const env: Record<string, string> =
      token && url.startsWith('https://')
        ? {
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'http.extraHeader',
            GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
          }
        : {}
    return { tree, url, slug, forge, token, env, branch: branchOf(intent.workId), base: baseOf(intent.params) }
  }

  /** fl-8: the build or cache files the change adds to its base (its parent, else the merge base with the remote-tracking base branch). */
  async function buildOutput(t: Awaited<ReturnType<typeof target>>): Promise<string[]> {
    const repository = t.tree.repository
    let base = t.tree.parent
    if (!base) {
      // No network: the remote-tracking ref this repository already holds; none held (or no common ancestor) leaves every file of the change counted as added.
      const held = await resolve(repository, remoteRef(config, t.base))
      base = held ? ((await mergeBase(repository, held, t.tree.commit)) ?? '') : ''
    }
    const against = base || (await git(repository, ['hash-object', '-t', 'tree', '/dev/null'])).trim()
    const added = (await git(repository, ['diff', '--no-renames', '--name-only', '-z', '--diff-filter=A', against, t.tree.commit])).split('\0').filter(Boolean)
    const named = added.filter((f) => BUILD_OUTPUT.test(f))
    const rest = added.filter((f) => !BUILD_OUTPUT.test(f))
    const ignored = base && rest.length ? await ignoredAt(git, repository, base, rest) : []
    return [...named, ...ignored].sort()
  }

  async function remoteCommit(t: Awaited<ReturnType<typeof target>>): Promise<string> {
    const listed = await git(t.tree.repository, ['ls-remote', t.url, localRef(t.branch)], t.env)
    return listed.trim().split(/\s+/)[0] ?? ''
  }

  async function api<T>(t: Awaited<ReturnType<typeof target>>, method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'System',
        ...(t.token ? { authorization: `Bearer ${t.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(config.apiBackstopMs ?? CLOCKS.githubApiBackstopMs),
    })
    if (!response.ok) {
      const text = (await response.text()).slice(0, 300)
      throw new GitHubError(`GitHub ${method} ${path}: HTTP ${response.status} ${text}`, response.status, text)
    }
    return (await response.json()) as T
  }

  /** The branch's open pull requests. */
  const pullsOf = async (t: Awaited<ReturnType<typeof target>>): Promise<Pull[]> =>
    t.forge === 'none' ? [] : api<Pull[]>(t, 'GET', `/repos/${t.slug}/pulls?head=${encodeURIComponent(`${t.slug.split('/')[0]}:${t.branch}`)}&state=open`)

  /** The open pull request for the branch that targets the configured base. */
  const openPull = async (t: Awaited<ReturnType<typeof target>>): Promise<Pull | undefined> => (await pullsOf(t)).find((p) => p.base?.ref === t.base)

  /** The base's tip on the remote, fetched so it can be merged with; '' when the base does not exist. */
  async function baseTip(t: Awaited<ReturnType<typeof target>>): Promise<string> {
    const tip = (await git(t.tree.repository, ['ls-remote', t.url, localRef(t.base)], t.env)).trim().split(/\s+/)[0] ?? ''
    if (tip) await git(t.tree.repository, ['fetch', '--quiet', t.url, localRef(t.base)], t.env)
    return tip
  }

  /**
   * After a merge has been observed: delete the Work's own `system/<work>` branch on the remote, over git like the push and the merge.
   * Best effort, never the effect's outcome: the result goes into the observed detail. Safe to repeat (replay, reconcile, retry) although
   * an unknown side effect is never retried blindly: it names one exact ref, and a ref already gone is success.
   */
  async function deleteBranch(t: Awaited<ReturnType<typeof target>>): Promise<Record<string, string>> {
    const ref = localRef(t.branch)
    const gone = async () => !(await remoteCommit(t))
    try {
      if (!t.branch.startsWith('system/') || t.branch === `system/${t.base}`) throw new Error(`${t.branch} is not a System work branch`)
      if (await gone()) return { branchDeleted: 'true' }
      await git(t.tree.repository, ['push', '--quiet', t.url, '--delete', ref], t.env)
      return { branchDeleted: 'true' }
    } catch (error) {
      if (await gone().catch(() => false)) return { branchDeleted: 'true' }
      return { branchDeleted: 'false', branchDeleteReason: (error as Error).message.replace(/\s+/g, ' ').slice(0, 300) }
    }
  }

  const holds = (t: Awaited<ReturnType<typeof target>>, ancestor: string, commit: string) => isAncestor(t.tree.repository, ancestor, commit)

  /** The merge base of two commits, or undefined when they share none (`merge-base` exits 1); any other failure throws. */
  async function mergeBase(repository: string, a: string, b: string): Promise<string | undefined> {
    try {
      return (await git(repository, ['merge-base', a, b])).trim()
    } catch (error) {
      if (error instanceof GitError && error.exitCode === 1) return undefined
      throw error
    }
  }

  /** Push `commit` to the system branch, moving it only from a commit System published; then reuse or open its pull request. */
  async function publishBranch(
    t: Awaited<ReturnType<typeof target>>,
    intent: EffectIntent,
    commit: string,
    pull: Pull | undefined,
    ready: boolean,
  ): Promise<{ pull: Pull | undefined; draft: boolean }> {
    const current = await remoteCommit(t)
    if (current !== commit) {
      if (current) {
        const ours = await resolve(t.tree.repository, `refs/system/artifacts/${current}`)
        if (!ours) throw new Error(`${t.branch} holds ${current}, which System did not publish; resolve it by hand`)
      }
      await git(t.tree.repository, ['push', '--quiet', t.url, `${commit}:${localRef(t.branch)}`, `--force-with-lease=${localRef(t.branch)}:${current}`], t.env)
    }
    if (t.forge === 'none') return { pull: undefined, draft: false }
    const merge = intent.params.merge === true
    pull ??= await api<Pull>(t, 'POST', `/repos/${t.slug}/pulls`, {
      title: `System ${t.branch.slice('system/'.length, 'system/'.length + 8)}: ${t.tree.commit.slice(0, 12)}`,
      head: t.branch,
      base: t.base,
      draft: !merge,
      body: [
        `Opened by System for Work \`${intent.workId}\`.`,
        '',
        `- commit: \`${t.tree.commit}\``,
        `- operation: \`${intent.operationId}\``,
        '',
        ...changedTestsSection(intent),
        merge
          ? `System merges this change into ${t.base} through its merge queue once the checks have passed on the merge with ${t.base}.`
          : 'System does not merge this pull request; review and merge by hand.',
      ].join('\n'),
    })
    if (ready && pull.draft) {
      await api(t, 'POST', '/graphql', {
        query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { isDraft } } }',
        variables: { id: pull.node_id },
      })
      return { pull, draft: false }
    }
    return { pull, draft: pull.draft }
  }

  /** The merge queue for one change: see the module comment. */
  async function mergeIn(t: Awaited<ReturnType<typeof target>>, intent: EffectIntent, open: Pull | undefined): Promise<EffectOutcome> {
    const change = t.tree.commit
    const failed = (reason: string): EffectOutcome => ({ state: 'failed', reason, detail: { repository: t.slug, branch: t.branch, commit: change } })
    /** A refusal a new change on the newer base can fix: `detail.base` is the Artifact of the tip, handed to the Worker as its starting point (sc-7). */
    const rejected = async (kind: 'conflict' | 'merge-check', tip: string, reason: string, failure?: FailureFields): Promise<EffectOutcome> => {
      const tree = await resolve(t.tree.repository, tip, 'tree')
      if (!tree) throw new Error(`${tip} has no tree in ${t.tree.repository}`)
      await pin(t.tree.repository, tip)
      const base = (
        await artifacts.put({
          ...GIT_TREE_KIND,
          content: { repository: t.tree.repository, commit: tip, tree, parent: tip },
          subject: { type: 'git-commit', ref: tip },
          classification: 'local-private',
          producer: { type: 'system', ref: 'git.publish' },
        })
      ).id
      return {
        state: 'failed',
        rejected: kind,
        ...(kind === 'conflict' ? { cause: 'conflict' as const } : {}),
        ...(failure ? { failure } : {}),
        reason,
        detail: { repository: t.slug, branch: t.branch, commit: change, baseCommit: tip, base },
      }
    }
    /** The commit of the approved merge Artifact, if it was made on `tip`. */
    const approvedOn = (subject: string, tip: string): string | undefined => {
      const content = artifacts.content<GitTreeContent>(subject, GIT_TREE_KIND.kind)
      return content?.parent === tip ? content.commit : undefined
    }
    /**
     * The files the change touches (against the tip) that the `gates:` of `gatesAt` select. When that file cannot be read for its
     * gates (refused by the format's parser, or git failing to read it), every file of the change is gated: a merge is held, never let through (fail closed).
     */
    const gatedPaths = async (t2: typeof t, tip: string, commit: string, gatesAt = tip): Promise<{ files: string[]; unreadable: boolean }> => {
      // No file at all is no gates (admission refuses a repository without one); a file the format refuses, or a git failure, is unreadable.
      const file = await readAt(t2.tree.repository, gatesAt, CHECKS_FILE).catch(() => '')
      const gates = file === undefined ? [] : gatesOf(file)
      if (gates !== undefined && !gates.length) return { files: [], unreadable: false }
      const changed = (await git(t2.tree.repository, ['diff', '--name-only', '-z', `${tip}...${commit}`])).split('\0').filter(Boolean)
      return gates === undefined ? { files: changed, unreadable: true } : { files: gatedFiles(changed, gates), unreadable: false }
    }
    /** Item gate-3: the gate paths of `change` that an Approval already covers. It is of the change's own commit (the merge's second parent, or the commit itself), under the gate list at the base tip it was given on. */
    const approvedGated = async (subject: string | undefined, tip: string, change: string): Promise<string[]> => {
      const content = subject ? artifacts.content<GitTreeContent>(subject, GIT_TREE_KIND.kind) : undefined
      if (!content?.parent) return []
      const commits = (await git(t.tree.repository, ['rev-list', '--parents', '-n', '1', content.commit]).catch(() => '')).trim().split(' ')
      if ((commits[2] ?? commits[0]) !== change) return []
      return gatedPaths(t, tip, change, content.parent).then(
        (g) => g.files,
        () => [],
      )
    }
    /** ckt-6: the checks that select the Work's files when none selects both them and a file the target changed since the Work's base (pinned checks read from the intent's criteria); else undefined. */
    const disjoint = async (tip: string): Promise<string[] | undefined> => {
      if (!intent.required?.length) return undefined
      const base = await mergeBase(t.tree.repository, tip, change)
      if (!base) return undefined
      const files = (a: string, b: string) =>
        git(t.tree.repository, ['diff', '--name-only', '--no-renames', '-z', `${a}..${b}`]).then((out) => out.split('\0').filter(Boolean))
      const [work, target] = [await files(base, change), await files(base, tip)]
      const names = new Set<string>()
      for (const { criteria } of intent.required) {
        const checks = artifacts.content<{ checks?: { name: string; paths?: string[]; on?: ('pull_request' | 'merge_group' | 'release')[] }[] }>(
          criteria,
          'checks',
        )?.checks
        if (!Array.isArray(checks)) return undefined
        const found = disjointChecks(checks, work, target)
        if (!found) return undefined
        for (const name of found) names.add(name)
      }
      return [...names]
    }
    const named = (ids: string[]): Record<string, string> => (ids.length ? { verdicts: ids.join(',') } : {})
    for (let round = 0; round < MERGE_ROUNDS; round++) {
      const tip = await baseTip(t)
      if (!tip) return failed(`${t.base} does not exist on ${config.remote}`)
      if (await holds(t, change, tip))
        return {
          state: 'applied',
          reason: `${t.base} already holds ${change}`,
          detail: { repository: t.slug, branch: t.branch, commit: change, merged: 'true', mergeCommit: tip, ...(await deleteBranch(t)) },
        }
      let commit = change
      let checkedOn: string | undefined
      let approvedMerge = false
      let pushedChecked = false
      let verdicts: string[] = []
      let mergeSubject: string | undefined
      let skippedChecks: string[] | undefined
      // The merge commit an operator approved is pushed as it is while the base is still the tip it was made on; any other is checked.
      const approved = intent.approvedMerge ? approvedOn(intent.approvedMerge, tip) : undefined
      // ADR-0027 decision 2: the merge the checks step checked is pushed as it is while the base is still its parent, and runs no check; it must hold the change.
      const checkedCommit = !approved && intent.checkedMerge ? approvedOn(intent.checkedMerge, tip) : undefined
      const pushChecked = checkedCommit && (await isAncestor(t.tree.repository, change, checkedCommit).catch(() => false)) ? checkedCommit : undefined
      if (!(await holds(t, tip, change))) {
        if (approved) {
          commit = approved
          approvedMerge = true
        } else if (pushChecked) {
          commit = pushChecked
          pushedChecked = true
        } else {
          const merged = await mergeTree(t.tree.repository, tip, change)
          if ('conflicts' in merged) return rejected('conflict', tip, `merge conflict with ${t.base} at ${tip.slice(0, 12)}: ${merged.conflicts.join(', ')}`)
          commit = (await git(t.tree.repository, ['commit-tree', merged.tree, '-p', tip, '-p', change, '-m', `Merge ${t.branch} into ${t.base}`])).trim()
          await pin(t.tree.repository, commit)
          const subject = (mergeSubject = (
            await artifacts.put({
              ...GIT_TREE_KIND,
              content: { repository: t.tree.repository, commit, tree: merged.tree, parent: tip },
              subject: { type: 'git-commit', ref: commit },
              classification: 'local-private',
              producer: { type: 'system', ref: 'git.publish' },
            })
          ).id)
          const skipped = await disjoint(tip).catch(() => undefined)
          if (skipped) skippedChecks = skipped
          else {
            if (!deps.check) return failed('the merge queue has no checks to run on the merge')
            const checked = await deps.check(subject, intent)
            verdicts = checked.verdicts ?? []
            const why = `checks on the merge with ${t.base} at ${tip.slice(0, 12)}: ${checked.verdict}: ${checked.reason}`
            if (checked.verdict === 'hold') return { ...failed(why), held: subject, detail: { ...failed(why).detail, mergeCommit: commit, ...named(verdicts) } }
            if (checked.verdict !== 'pass') {
              const refused = await rejected('merge-check', tip, why, checked.failure)
              return { ...refused, detail: { ...refused.detail, ...named(verdicts) } }
            }
            checkedOn = tip
          }
        }
      } else if (approved === change) approvedMerge = true
      // Item gate-1: a change touching a gate path (the base's list, never the change's own) waits for the Operator's Approval of the commit that would go in.
      // The Approval is of the change's commit, so main moving on does not ask again (the merge checks above still ran); a gate list widened since covers more of it and does.
      const gates = approvedMerge ? { files: [], unreadable: false } : await gatedPaths(t, tip, change)
      let gated = gates.files
      if (gated.length) {
        const covered = await approvedGated(intent.approvedMerge, tip, change)
        gated = gated.filter((file) => !covered.includes(file))
      }
      if (gated.length) {
        mergeSubject ??= (
          await artifacts.put({
            ...GIT_TREE_KIND,
            content: { repository: t.tree.repository, commit, tree: (await resolve(t.tree.repository, commit, 'tree'))!, parent: tip },
            subject: { type: 'git-commit', ref: commit },
            classification: 'local-private',
            producer: { type: 'system', ref: 'git.publish' },
          })
        ).id
        const why = gates.unreadable
          ? `cannot read the gates of ${CHECKS_FILE} at ${tip.slice(0, 12)}, so every file of the change is held: ${gated.join(', ')}; \`system approve ${intent.workId}\` approves commit ${commit}`
          : `the change touches gate paths ${gated.join(', ')} (gates of ${CHECKS_FILE} at ${tip.slice(0, 12)}); \`system approve ${intent.workId}\` approves commit ${commit}`
        return { ...failed(why), held: mergeSubject, detail: { ...failed(why).detail, mergeCommit: commit, gated: gated.join(',') } }
      }
      const { pull } = await publishBranch(t, intent, commit, open, true)
      open = pull
      try {
        await git(t.tree.repository, ['push', '--quiet', t.url, `${commit}:${localRef(t.base)}`, `--force-with-lease=${localRef(t.base)}:${tip}`], t.env)
      } catch (error) {
        // The lease failed only if the base moved: merge again with the new tip.
        if ((await git(t.tree.repository, ['ls-remote', t.url, localRef(t.base)], t.env)).startsWith(tip)) throw error
        continue
      }
      return {
        state: 'applied',
        reason: `merged ${change} into ${t.base} as ${commit}${checkedOn ? `, checked on its merge with ${checkedOn.slice(0, 12)}` : ''}${skippedChecks ? `, re-check skipped: disjoint (${skippedChecks.join(', ')})` : ''}${approvedMerge ? ', approved by the operator' : ''}${pushedChecked ? `, pushed the checked merge with ${tip.slice(0, 12)}` : ''}`,
        detail: { ...detail(t, pull, false, commit), ...(await deleteBranch(t)), ...(checkedOn ? { checkedOn } : {}), ...named(verdicts) },
      }
    }
    return failed(`${t.base} kept moving during ${MERGE_ROUNDS} merges; run the step again`)
  }

  const detail = (t: Awaited<ReturnType<typeof target>>, pull: Pull | undefined, draft: boolean, merge?: string): Record<string, string> => ({
    repository: t.slug,
    branch: t.branch,
    commit: t.tree.commit,
    ...(pull ? { pullRequest: String(pull.number), url: pull.html_url, draft: String(draft) } : { forge: 'none' }),
    ...(merge ? { merged: 'true', mergeCommit: merge } : {}),
  })

  return {
    ref: 'github',
    version: '1',
    capabilities: ['git.publish'],
    accepts: [GIT_TREE_KIND.kind],
    validate(_capability, params) {
      for (const key of Object.keys(params))
        if (key !== 'ready' && key !== 'merge' && key !== 'base') throw new Error(`unknown parameter ${key}; git.publish takes only ready, merge and base`)
      if ('ready' in params && typeof params.ready !== 'boolean') throw new Error('ready must be true or false')
      if ('merge' in params && typeof params.merge !== 'boolean') throw new Error('merge must be true or false')
      if ('base' in params && (typeof params.base !== 'string' || !BATCH_SHAPE.test(params.base)))
        throw new Error('base must be a Batch branch, <batch prefix><name> (m/<name> by default, ckt-7)')
      if (params.merge === true && params.ready === true) throw new Error('merge and ready cannot be combined; a merged pull request is already ready')
      // A milestone branch is merged into on the same allowlist entry as the configured base: the branch is cut from it.
      if (params.merge === true && !config.mergeInto.includes(config.base)) {
        throw new Error(`merge: true is refused: base ${config.base} is not in mergeInto [${config.mergeInto.join(', ')}], the branches System may merge into`)
      }
    },
    approval: (intent) => (intent.params.ready === true ? READY : undefined),
    async apply(intent): Promise<EffectOutcome> {
      const t = await target(intent)
      const merge = intent.params.merge === true
      const output = await buildOutput(t)
      if (output.length) {
        return {
          state: 'failed',
          rejected: 'build-output',
          reason: `the change adds build or cache output, which is never published; remove ${output.join(', ')} from it (and keep it out of the commit)`,
          detail: { repository: t.slug, branch: t.branch, commit: t.tree.commit },
        }
      }
      // ADR-0008 decision 2: a pull request for the branch aimed elsewhere is never merged or retargeted.
      const open = await pullsOf(t)
      let pull = open.find((p) => p.base?.ref === t.base)
      const elsewhere = open.find((p) => p.base?.ref !== t.base)
      if (!pull && elsewhere) {
        return {
          state: 'failed',
          reason: `pull request #${elsewhere.number} for ${t.branch} targets ${elsewhere.base?.ref ?? 'an unknown base'}, not ${t.base}; resolve it by hand`,
          detail: detail(t, elsewhere, elsewhere.draft),
        }
      }
      if (merge) return inQueue(`${t.url}#${t.base}`, () => mergeIn(t, intent, pull))
      const published = await publishBranch(t, intent, t.tree.commit, pull, intent.params.ready === true)
      const draft = published.draft
      pull = published.pull
      return {
        state: 'applied',
        reason: pull
          ? `pushed ${t.tree.commit} to ${t.branch} and ${draft ? 'opened a draft' : 'marked ready'} pull request #${pull.number}`
          : `pushed ${t.tree.commit} to ${t.branch}; the remote has no forge, so no pull request`,
        detail: detail(t, pull, draft),
      }
    },
    async reconcile(intent): Promise<Reconciled> {
      const merge = intent.params.merge === true
      let t: Awaited<ReturnType<typeof target>>
      let current: string
      try {
        t = await target(intent)
        if (merge) {
          const tip = await baseTip(t)
          if (tip && (await holds(t, t.tree.commit, tip)))
            return {
              state: 'applied',
              reason: `${t.base} holds ${t.tree.commit}`,
              detail: { repository: t.slug, branch: t.branch, commit: t.tree.commit, merged: 'true', mergeCommit: tip, ...(await deleteBranch(t)) },
            }
          return { state: 'absent', reason: `${t.base} does not hold ${t.tree.commit}` }
        }
        current = await remoteCommit(t)
      } catch (error) {
        return { state: 'unknown', reason: `cannot read the remote: ${(error as Error).message}` }
      }
      if (current !== t.tree.commit) return { state: 'absent', reason: `branch ${t.branch} does not hold ${t.tree.commit}` }
      if (t.forge === 'none') return { state: 'applied', reason: `branch ${t.branch} holds the commit`, detail: detail(t, undefined, false) }
      let pull: Pull | undefined
      try {
        pull = await openPull(t)
      } catch (error) {
        return { state: 'unknown', reason: `cannot read pull requests: ${(error as Error).message}` }
      }
      if (!pull) return { state: 'absent', reason: `branch ${t.branch} holds the commit, but no open pull request` }
      if (intent.params.ready === true && pull.draft) return { state: 'absent', reason: `pull request #${pull.number} is still a draft` }
      return { state: 'applied', reason: `branch ${t.branch} holds the commit; pull request #${pull.number} is open`, detail: detail(t, pull, pull.draft) }
    },
  }
}
