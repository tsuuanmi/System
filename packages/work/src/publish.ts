/** The first external Effect: git pushes and GitHub CLI calls, outside the record-writing lane. */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { git, GitError, resolve, snapshot, type GitOptions, type GitTree } from '@system/git'
import { partsOf, shortPart } from '@system/api/evidence'
import type { WorkView } from '@system/api'
import type { Worker } from './ports.ts'
import { oneProvider, type WorkState } from './record.ts'
import { shownStatus, type Criterion, type Task } from './task.ts'

const run = promisify(execFile)
const fields = 'number,url,state,isDraft,baseRefName,headRefName,headRefOid'
const prSchema = z.object({
  number: z.number().int().positive(),
  url: z.string().url(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  isDraft: z.boolean(),
  baseRefName: z.string(),
  headRefName: z.string(),
  headRefOid: z.string().regex(/^[0-9a-f]{40}$/),
  comments: z.array(z.object({ body: z.string(), url: z.string(), viewerDidAuthor: z.boolean() })).optional(),
})
type PullRequest = z.infer<typeof prSchema>
type Outcome = NonNullable<WorkView['publication']>['attempts'][number]
/** A try that the same try made again cannot better: the pull request is closed or merged, its branch moved, its base branch holds its head, a text holds a login value or the change is too large to look through. */
export class Refused extends Error {}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const gh = (args: string[]): Promise<string> => ghRun(['pr', ...args])

/** A `gh` that has not answered after `limitMs`, else 20 seconds, is killed and the error says so. Only a call that reads names a limit: any other may have done its work. */
export async function ghRun(args: string[], input?: string, limitMs?: number): Promise<string> {
  try {
    const call = run('gh', args, {
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
      timeout: limitMs ?? 20_000,
      killSignal: limitMs === undefined ? 'SIGTERM' : 'SIGKILL',
      maxBuffer: 4 * 1024 * 1024,
    })
    // A `gh` that exits before it reads closes the pipe: the write then fails with EPIPE, and the exit status is the answer.
    call.child.stdin?.on('error', () => {})
    if (input !== undefined) call.child.stdin?.end(input)
    return (await call).stdout.trim()
  } catch (error) {
    const failure = error as Error & { code?: string | number; stdout?: string; stderr?: string; signal?: string; killed?: boolean }
    if (limitMs !== undefined && failure.signal === 'SIGKILL') throw new Error(`gh did not answer in ${limitMs / 1000} s`)
    if (failure.killed && typeof failure.code !== 'string') throw new Error('gh did not answer in 20 s; what it was asked to do may have been done')
    throw Object.assign(new Error(failure.code === 'ENOENT' ? 'gh is not installed' : (failure.stderr || failure.message).trim()), { stdout: failure.stdout })
  }
}

/** How long a call of `remoteGit` that names no limit may take, so that a remote that never answers leaves no publication open. A test shortens it. */
export const REMOTE_LIMIT = { timeoutMs: 60_000 }

/** Keep the Host's transport/login environment, excluding inherited repository selectors. */
function remoteGit(repository: string, args: string[], options: GitOptions = {}): Promise<string> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) => value !== undefined && (!key.startsWith('GIT_') || ['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'GIT_SSL_CAINFO'].includes(key)),
    ),
  ) as Record<string, string>
  return git(repository, args, env, { ...REMOTE_LIMIT, ...options })
}

/**
 * The commit `branch` has on the remote now. It is fetched into a ref only this call knows, which is deleted again:
 * FETCH_HEAD is one file of the checkout that every fetch there writes, so it may name what another process fetched.
 * An empty `--refmap` keeps the remote-tracking branches where they are.
 */
export async function fetchBranch(repository: string, remote: string, branch: string): Promise<string> {
  const ref = `refs/system/fetch/${randomUUID()}`
  try {
    await remoteGit(repository, ['fetch', '--no-tags', '--no-write-fetch-head', '--refmap=', '--', remote, `refs/heads/${branch}:${ref}`])
    const commit = await resolve(repository, ref)
    if (!commit) throw new Error(`the branch ${branch} has no commit on ${remote}`)
    return commit
  } finally {
    await git(repository, ['update-ref', '-d', ref]).catch(() => undefined)
  }
}

export async function repairHead(repository: string, remote: string, branch: string): Promise<GitTree> {
  return snapshot(repository, await fetchBranch(repository, remote, branch))
}

const notReplaced = (pr: Pick<PullRequest, 'url' | 'state'>) => `pull request ${pr.url} is ${pr.state.toLowerCase()}; it will not be replaced`
const branchMoved = 'the pull request branch moved; a new repair is needed'
/** What the look before a repair starts may take: the lane waits for it. */
const LOOK_MS = 10_000

/**
 * Why the commit of a repair could not be published any more, for the reason `publishCandidate` would give: its pull
 * request is not open, or its branch is no longer at the head the repair starts from. The git host and the remote are asked
 * once each, at the same time, and one that does not answer says nothing. Undefined when neither gives a reason.
 */
export async function repairOutdated(
  repository: string,
  remote: string,
  { branch, number, repository: target }: { branch: string; number: number; repository: string },
  head: string,
): Promise<string | undefined> {
  const [pr, tip] = await Promise.all([
    ghRun(['pr', 'view', String(number), '--repo', target, '--json', 'url,state'], undefined, LOOK_MS)
      .then((answer) => prSchema.pick({ url: true, state: true }).parse(JSON.parse(answer)))
      .catch(() => undefined),
    remoteGit(repository, ['ls-remote', '--', remote, `refs/heads/${branch}`], { timeoutMs: LOOK_MS })
      .then((answer) => answer.split('\t')[0])
      .catch(() => undefined),
  ])
  if (pr && pr.state !== 'OPEN') return notReplaced(pr)
  // A branch that is gone has no line. The pull request says what became of it.
  return tip && tip !== head ? branchMoved : undefined
}

/** Fetch a commit by its ID, for a pull request whose branch may be gone. */
const fetchCommit = (repository: string, remote: string, commit: string) =>
  remoteGit(repository, ['fetch', '--no-tags', '--no-write-fetch-head', '--refmap=', '--', remote, commit])

/**
 * The head of a pull request's branch and its merge base with the base branch, both as the remote has them now. Nothing is
 * branched or pinned. With `pull`, a merged pull request whose branch cannot be fetched has the head the git host names.
 */
export async function reviewHead(
  repository: string,
  remote: string,
  branch: string,
  base: string,
  pull?: { repository: string; number: number },
): Promise<{ head: GitTree; mergeBase: string }> {
  const head = await repairHead(repository, remote, branch).catch(async (error: unknown) => {
    const pr = pull && (await readPullRequest(pull.repository, pull.number))
    if (pr?.state !== 'MERGED') throw error
    await fetchCommit(repository, remote, pr.headRefOid)
    return snapshot(repository, pr.headRefOid)
  })
  const tip = await fetchBranch(repository, remote, base)
  let mergeBase: string
  try {
    mergeBase = (await git(repository, ['merge-base', head.commit, tip])).trim()
  } catch {
    throw new Error(`the head ${head.commit} and the base branch ${base} have no merge base`)
  }
  return { head, mergeBase }
}

/** A mention of a user or team notifies them: put each one outside a code block and a code span in a code span, where it is shown and notifies nobody. A fenced block ends at a fence of its own character at least as long as the one that opened it; a code span ends at the next run of backticks of exactly its length. */
export function inertMentions(text: string, mention = /(?<![\w@/])@[A-Za-z0-9][\w-]*(?:\/[\w.-]+)?/g): string {
  const inline = (chunk: string): string => {
    const parts: { text: string; code: boolean }[] = []
    const loose: number[] = []
    let plain = ''
    for (let at = 0; at < chunk.length; ) {
      if (chunk[at] !== '`') {
        plain += chunk[at++]
        continue
      }
      const run = /^`+/.exec(chunk.slice(at))![0].length
      let close = -1
      for (let from = at + run, next; (next = chunk.indexOf('`', from)) !== -1; from = next + /^`+/.exec(chunk.slice(next))![0].length) {
        if (/^`+/.exec(chunk.slice(next))![0].length === run) {
          close = next
          break
        }
      }
      if (close === -1) {
        plain += '`'.repeat(run)
        loose.push(run)
        at += run
        continue
      }
      if (plain) parts.push({ text: plain, code: false })
      plain = ''
      parts.push({ text: chunk.slice(at, close + run), code: true })
      at = close + run
    }
    if (plain) parts.push({ text: plain, code: false })
    let width = 1
    while (loose.includes(width)) width++
    const tick = '`'.repeat(width)
    return parts
      .map((part, index) =>
        part.code
          ? part.text
          : part.text.replace(mention, (found, offset: number) => {
              const before = offset > 0 ? part.text[offset - 1] === '`' : index > 0
              const after = offset + found.length < part.text.length ? part.text[offset + found.length] === '`' : index < parts.length - 1
              return `${before ? ' ' : ''}${tick}${found}${tick}${after ? ' ' : ''}`
            }),
      )
      .join('')
  }
  const out: string[] = []
  let pending: string[] = []
  let fence: { char: string; length: number } | undefined
  const flush = () => {
    if (pending.length) out.push(inline(pending.join('\n')))
    pending = []
  }
  for (const line of text.split('\n')) {
    if (fence) {
      out.push(line)
      const close = /^[ \t]*(`{3,}|~{3,})[ \t]*\r?$/.exec(line)
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = undefined
      continue
    }
    const open = /^[ \t]*(`{3,}(?=[^`]*$)|~{3,})/.exec(line)
    if (open) {
      flush()
      out.push(line)
      fence = { char: open[1]![0]!, length: open[1]!.length }
      continue
    }
    pending.push(line)
  }
  flush()
  return out.join('\n')
}

/** Ask the git host to render a Markdown body, as it would a comment on the repository, and answer whether the rendering holds a link that notifies a user or a team. Nothing is posted. The text goes in a JSON body on standard input, never as an argument. */
export async function rendersMention(repository: string, body: string): Promise<boolean> {
  return (await rendering(repository, body)).mention
}

/** What the git host's rendering of a body holds: whether it notifies a user or a team, and the address of each link it makes as a reference to an issue, a pull request or a discussion (`issue-link`). */
async function rendering(repository: string, body: string): Promise<{ mention: boolean; addresses: string[] }> {
  const html = await ghRun(['api', 'markdown', '--input', '-'], JSON.stringify({ mode: 'gfm', context: repository, text: body }))
  const addresses = [...html.matchAll(/<a\b[^>]*>/g)].flatMap(([tag]) =>
    /\bclass="[^"]*\bissue-link\b/.test(tag) ? [/\bhref="([^"]*)"/.exec(tag)?.[1]?.replaceAll('&amp;', '&')].filter((one): one is string => !!one) : [],
  )
  return { mention: /<[^>]*\bclass="[^"]*\b(?:user|team)-mention\b/.test(html), addresses }
}

/** A text as a pattern that finds it. */
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A run of backticks longer than any in the text, and at least `least` long. */
const ticks = (text: string, least: number): string => '`'.repeat(Math.max(least, ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1)))

/** A text fenced with a fence longer than any run of backticks in it, so nothing inside is rendered. */
const fenced = (text: string): string => {
  const fence = ticks(text, 3)
  return `${fence}\n${text}\n${fence}`
}

/** A text with its lines broken at spaces to at most 100 characters, because the git host wraps no code block; a longer word stays whole. */
const wrapped = (text: string): string => {
  let width = 0
  return text.replace(/([ \n]?)([^ \n]*)/g, (_found, gap: string, word: string) => {
    const before = gap === ' ' && width + 1 + word.length > 100 ? '\n' : gap
    width = before === ' ' ? width + 1 + word.length : word.length
    return before + word
  })
}

/** A text of one line in a code span, so nothing inside is rendered. */
const span = (text: string): string => {
  const tick = ticks(text, 1)
  const pad = text.includes('`') ? ' ' : ''
  return `${tick}${pad}${text}${pad}${tick}`
}

/**
 * Whether a Markdown text may hold a heading of its own, which would look like one of the body: a line of `#`, also in a
 * list item or a quote, or a line of `=` or `-` right under a text. A line in a fence is no heading, and neither is one
 * four spaces in unless a list item stands above it. It does not parse Markdown: where the lines alone do not say it (a
 * rule right under a list item or a quote, code indented in one), the answer is yes. It is asked of a `contained` text,
 * whose fences are all whole.
 */
function headed(text: string): boolean {
  let fence: string | undefined
  let listed = false
  let above = false
  for (const line of text.split(/\r\n?|\n/)) {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = undefined
      continue
    }
    fence = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1]
    if (fence) {
      above = false
      continue
    }
    listed ||= /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(line)
    const code = !listed && /^(?: {4}| {0,3}\t)/.test(line)
    if (!code && /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t])*#{1,6}(?:[ \t]|$)/.test(line)) return true
    if (!code && above && /^[ \t>]*(?:=+|-+)[ \t]*$/.test(line)) return true
    above = (above || !code) && /[^ \t>]/.test(line)
  }
  return false
}

/**
 * Whether a Markdown text surely ends where it ends: it leaves no fence open, and every `<` that could begin a tag or a
 * comment stands in a whole fence or in a code span of one line. It does not parse Markdown: where the line alone does not
 * say what is code (a fence in a list item, a code span over two lines, an escaped backtick, a cell), the answer is no.
 * Only spaces and tabs may follow a closing fence or make a line blank: any other `\s` is text to the git host.
 */
function contained(text: string): boolean {
  const tag = /<[A-Za-z/!?]/
  let fence: { indent: string; run: string } | undefined
  let tagged = false
  let unsure = false
  for (const line of text.split(/\r\n?|\n/)) {
    if (fence) {
      if (/[^ \t]/.test(line) && !line.startsWith(fence.indent)) return false
      const [, indent, run] = /^(\s*)(`{3,}|~{3,})[ \t]*$/.exec(line) ?? []
      if (!run || run[0] !== fence.run[0] || run.length < fence.run.length) continue
      if (indent !== fence.indent) return false
      fence = undefined
      continue
    }
    const [, indent, run] = /^((?:\s|[-*+>]|\d+[.)])*)(`{3,}(?=[^`]*$)|~{3,})/.exec(line) ?? []
    if (run) {
      if (!/^ {0,3}$/.test(indent!)) return false
      fence = { indent: indent!, run }
      continue
    }
    const rest = line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, '')
    if (tag.test(line)) {
      if (tag.test(rest) || line.includes('|')) return false
      tagged = true
    }
    if (rest.includes('`') || line.includes('\\`')) unsure = true
  }
  return !fence && !(tagged && unsure)
}

const shownAsWritten = 'This text is shown as written, because rendered it would notify someone or refer to an issue or a pull request.'
const fieldsShownAsWritten = 'The fields of the Task are shown as written, because rendered they would notify a user or a team.'

/** The one rule for the body of a pull request: ask the git host how the usual text renders, and post the usual text unless it would notify, then the form that cannot. A comment may not refer to an issue either. */
async function chosen(repository: string, usual: string, safe: () => string): Promise<string> {
  return (await rendersMention(repository, usual)) ? safe() : usual
}

/** A round's comment refers to no issue, pull request or discussion and notifies nobody: the usual text if its rendering does neither, else each address it links written in a code span, else the text as written, also where the code spans make another form longer than the git host takes. */
async function roundPosting(repository: string, line: string, body: string, usual: string, safe: string): Promise<string> {
  if (usual.length > HOST_LIMIT) return safe
  const first = await rendering(repository, usual)
  if (!first.mention && !first.addresses.length) return usual
  const addresses = [...new Set(first.addresses)].filter((address) => body.includes(address)).sort((a, b) => b.length - a.length)
  const coded = `${line}\n\n${inertMentions(inertMentions(body), new RegExp(addresses.map(escaped).join('|'), 'g'))}\n`
  if (addresses.length && coded.length <= HOST_LIMIT) {
    const second = await rendering(repository, coded)
    if (!second.mention && !second.addresses.length) return coded
  }
  return safe
}

/** Post the result of a research round as one comment, unless the pull request already holds it from the login of `gh`: the answer of an earlier post may have been lost. */
export async function postRound(
  repository: string,
  number: number,
  line: string,
  text: string,
  guard: (text: string, location: string) => void,
): Promise<Omit<Outcome, 'at'>> {
  let pr: PullRequest | undefined
  try {
    const found = (current: PullRequest) => current.comments?.find((comment) => comment.viewerDidAuthor && comment.body.split('\n')[0] === line)
    pr = await readPullRequest(repository, number, true)
    const earlier = found(pr)
    if (earlier) return { outcome: 'found', number, url: pr.url, comment: earlier.url }
    if (pr.state !== 'OPEN') throw new Error(`the round's pull request is not open: it is ${pr.state.toLowerCase()}`)
    const body = text.trim()
    const usual = `${line}\n\n${inertMentions(body)}\n`
    const safe = `${line}\n\n${shownAsWritten}\n\n${fenced(body)}\n`
    guard(usual, 'the research result')
    guard(safe, 'the research result')
    const posting = await roundPosting(repository, line, body, usual, safe)
    await withBody(posting, (file) => gh(['comment', String(number), '--repo', repository, '--body-file', file]))
    pr = await readPullRequest(repository, number, true)
    const posted = found(pr)
    if (!posted) throw new Error('the git host did not return the posted comment')
    return { outcome: 'opened', number, url: pr.url, comment: posted.url }
  } catch (error) {
    return { outcome: 'failed', reason: message(error), number, ...(pr ? { url: pr.url } : {}) }
  }
}

/** What a review says in its short part and its last line. */
export interface Findings {
  /** Each important finding of the short part, as written. */
  important: string[]
  /** Whether the short part or the last line names an important finding. */
  open: boolean
  /** Absent unless both parts are there in their form and agree on the number of important findings. */
  numbers?: { important: number; minor: number; weakened: number }
}

/** The findings of a reading of the diff, which ends with its short part. */
export function diffFindingsOf(text: string): Pick<Findings, 'important'> & { minor?: number } {
  const { important, minor, whole } = shortPart(text.trimEnd().split(/\r?\n/))
  return { important, ...(whole ? { minor } : {}) }
}

export function findingsOf(text: string): Findings {
  const {
    line: evidence,
    short: { important, minor, whole },
  } = partsOf(text)
  const said = evidence?.important ?? NaN
  return {
    important,
    open: important.length > 0 || said > 0,
    ...(whole && evidence && said === important.length ? { numbers: { important: said, minor, weakened: evidence.weakened } } : {}),
  }
}

/** A review, a repair or a reading of the diff, as the comment on its pull request names it. */
export interface Entry {
  /** The Work, or the Attempt of a Work that goes on through its review or of a reading of the diff. */
  work: string
  /** The head a review read, or the commit a repair pushed. */
  head: string
  /** Of a review. */
  found?: Findings
  /** Makes a finding fit to publish. Without it no finding of this review is shown. */
  clean?: (text: string) => string
  /** Of a reading of the diff alone, which is no review: who wrote it, what it found, and whether a part of the change was not shown to it. */
  diff?: { provider: string; part: boolean } & ReturnType<typeof diffFindingsOf>
}

/** The first line of the one comment on the reviews and repairs of a pull request, by which the Host finds it. */
export const SUMMARY = 'System Host: the reviews and repairs of this pull request'
const SUMMARY_LIMIT = 2_500
/** The room of the lines that name Works: the newest ones take it. */
const WORKS_ROOM = 1_100
/** The room of the lines that name readings of the diff, which take none from the reviews. */
const DIFFS_ROOM = 700
/** A finding is cut at its end after it was made fit to publish. A line far longer is only counted: a cut before that could leave half a path or half a line of the Memory. */
const FINDING_SHOWN = 300
const FINDING_READ = 1_000

/** A finding in the form the comment shows, before it is cut: the one that is read for a login value. Undefined when it is only counted. */
export const shownFinding = (finding: string, clean: (text: string) => string): string | undefined =>
  finding.length > FINDING_READ ? undefined : clean(finding).replace(/\s+/g, ' ')

/** The one comment on the reviews and repairs of a pull request, in their order. `head` is the newest head, absent when it is not known. */
export function summaryBody(all: readonly Entry[], head: string | undefined, asWritten = false): string {
  const entries = all.filter(({ diff }) => !diff)
  const newest = entries.filter((entry) => entry.found && entry.head === head)
  const open = newest.filter(({ found }) => found!.open).length
  const unknown = newest.filter(({ found }) => !found!.numbers).length
  const state =
    head === undefined
      ? '**Not known:** the newest head could not be read.'
      : `${
          newest.length === 0
            ? '**Not reviewed:** no review has read'
            : open
              ? `**Not clean:** ${open} of ${newest.length} review(s) name an important finding on`
              : unknown
                ? `**Not known:** the numbers of ${unknown} of ${newest.length} review(s) are unknown on`
                : `**Clean:** none of ${newest.length} review(s) names an important finding on`
        } the newest head \`${head}\`.`

  const works: string[] = []
  let room = WORKS_ROOM
  for (const { work, head: at, found } of entries.toReversed()) {
    const numbers = found?.numbers
    const line = `- ${found ? 'Review' : 'Repair'} \`${work}\`, head \`${at.slice(0, 12)}\`${!found ? '' : numbers ? `: important ${numbers.important}, minor ${numbers.minor}, tests weakened ${numbers.weakened}` : ': numbers unknown'}`
    room -= line.length + 1
    if (room < 0) break
    works.unshift(line)
  }
  const earlier = entries.length - works.length
  if (earlier) works.unshift(`- ${earlier} earlier one(s) are left out here; \`system work list\` has them.`)

  const parts = [SUMMARY, state, ...(asWritten ? [shownAsWritten] : []), works.join('\n')]
  const foot =
    'The Host wrote this from its records; it does not know of a commit pushed since. The whole text of a review is its `result`, and that of a repair its `task` and report: `system work show --work <Work ID>` names them, and `system artifact read --artifact <Artifact ID>` opens one.' +
    (entries.some(({ work }) => work.includes('.'))
      ? ' An ID with a dot is an Attempt of the Work before the dot: there the text of a review is the `output` of the Attempt.'
      : '')
  const heading = 'Important findings on the newest head:'
  const shown: string[] = []
  const left = new Map<string, number>()
  // 250: the line that counts what is left out, and the empty lines between the parts.
  room = SUMMARY_LIMIT - [...parts, heading, foot].join('\n\n').length - 250
  /** Add the findings of one that fit the room, and count the others. */
  const list = ({ work, clean }: Entry, findings: readonly string[], shown: string[], left: Map<string, number>) => {
    for (const finding of findings) {
      let line: string | undefined
      const whole = room > 0 && clean ? shownFinding(finding, clean) : undefined
      if (whole !== undefined) {
        const text = whole.length > FINDING_SHOWN ? `${whole.slice(0, FINDING_SHOWN).replace(/[\uD800-\uDBFF]$/, '')}…` : whole
        line = `- \`${work}\`: ${asWritten || !contained(text) ? span(text) : inertMentions(text)}`
        room -= line.length + 1
      }
      if (line !== undefined && room >= 0) shown.push(line)
      else left.set(work, (left.get(work) ?? 0) + 1)
    }
  }
  const count = (left: Map<string, number>, others: string) => {
    const named = [...left.keys()]
      .slice(0, 4)
      .map((work) => `\`${work}\``)
      .join(', ')
    return left.size
      ? [
          `- ${[...left.values()].reduce((sum, count) => sum + count, 0)} important finding(s) are left out here; they are in the text of ${named}${left.size > 4 ? ` and other ${others}` : ''}.`,
        ]
      : []
  }
  for (const entry of newest) list(entry, entry.found!.important, shown, left)
  shown.push(...count(left, 'reviews'))
  const body = [...parts, ...(shown.length ? [heading, shown.join('\n')] : [])]
  const readings = all.filter(({ diff }) => diff)
  if (!readings.length) return [...body, foot].join('\n\n') + '\n'

  // Behind all that is said of the reviews and without a word of it changed: a reading of the diff takes nothing from them.
  const lines: string[] = []
  room = DIFFS_ROOM
  for (const { work, head: at, diff } of readings.toReversed()) {
    const { provider, part, important, minor } = diff!
    const line = `- \`${provider}\` in \`${work}\`, head \`${at.slice(0, 12)}\`: read only the diff and does not count; ${minor === undefined ? 'numbers unknown' : `important ${important.length}, minor ${minor}`}${part ? '; a part of the change was not shown to it' : ''}`
    room -= line.length + 1
    if (room < 0) break
    lines.unshift(line)
  }
  if (lines.length < readings.length) lines.unshift(`- ${readings.length - lines.length} earlier one(s) are left out here.`)
  const about = 'Readings of the diff alone, which are no reviews. The text of one is the `output` of its Attempt:'
  const unproven = 'What they call important on the newest head, not checked by anybody:'
  const [told, untold] = [[] as string[], new Map<string, number>()]
  room = SUMMARY_LIMIT - [...body, about, lines.join('\n'), unproven, foot].join('\n\n').length - 250
  for (const entry of readings) if (entry.head === head) list(entry, entry.diff!.important, told, untold)
  told.push(...count(untold, 'readings'))
  return [...body, about, lines.join('\n'), ...(told.length ? [unproven, told.join('\n')] : []), foot].join('\n\n') + '\n'
}

/** The head a pull request has now: that of its branch on the remote, since the git host can answer with an older one right after a push; once the branch is gone, the last one the git host has. Undefined when the remote does not answer. */
export async function newestHead(repository: string, remote: string, pr: Pick<PullRequest, 'headRefName' | 'headRefOid'>): Promise<string | undefined> {
  const answer = await remoteGit(repository, ['ls-remote', '--', remote, `refs/heads/${pr.headRefName}`], { timeoutMs: LOOK_MS }).catch(() => undefined)
  return answer === undefined ? undefined : answer.split('\t')[0] || pr.headRefOid
}

/**
 * Write the one comment on the reviews and repairs of a pull request: post it, or change the one that this login wrote.
 * `compose` makes it from the records once the pull request was read. Where `guard` refuses it, it is written without any
 * finding, and `reason` says so. Two calls for one pull request must not overlap.
 */
export async function postSummary(
  repository: string,
  number: number,
  compose: (pr: PullRequest) => Promise<(asWritten: boolean, findings: boolean) => string>,
  guard: (text: string, location: string) => void,
): Promise<{ outcome: 'opened' | 'found'; url: string; comment: string; reason?: string }> {
  const own = ({ comments }: PullRequest) => comments?.find((comment) => comment.viewerDidAuthor && comment.body.split(/\r?\n/)[0] === SUMMARY)
  let pr = await readPullRequest(repository, number, true)
  const body = await compose(pr)
  const location = 'the comment on the reviews and repairs'
  let [usual, safe] = [body(false, true), body(true, true)]
  let refused: { reason?: string } = {}
  try {
    guard(usual, location)
    guard(safe, location)
  } catch (error) {
    refused = { reason: `${message(error)}; it was written without any finding` }
    // Without a finding nothing in it can notify: one form is enough.
    usual = safe = body(false, false)
    guard(usual, location)
  }
  const earlier = own(pr)
  if (earlier && [usual, safe].some((one) => one.trim() === earlier.body.trim())) return { outcome: 'found', url: pr.url, comment: earlier.url, ...refused }
  const shown = await rendering(repository, usual)
  const posting = shown.mention || shown.addresses.length ? safe : usual
  if (earlier) {
    try {
      await ghRun(
        ['api', '--method', 'PATCH', `repos/${repository}/issues/comments/${/\d+$/.exec(earlier.url)?.[0]}`, '--input', '-'],
        JSON.stringify({ body: posting }),
      )
      return { outcome: 'found', url: pr.url, comment: earlier.url, ...refused }
    } catch (error) {
      // Somebody deleted it meanwhile, unless it is still there.
      if (!/HTTP 404/.test(message(error)) || own(await readPullRequest(repository, number, true))) throw error
    }
  }
  await withBody(posting, (file) => gh(['comment', String(number), '--repo', repository, '--body-file', file]))
  pr = await readPullRequest(repository, number, true)
  const posted = own(pr)
  if (!posted) throw new Error('the git host did not return the posted comment')
  return { outcome: 'opened', url: pr.url, comment: posted.url, ...refused }
}

/** Whether the git host says that a repository is public. It throws when there is no answer or none that says it. */
export async function isPublic(repository: string): Promise<boolean> {
  const answer = z
    .object({ private: z.boolean(), visibility: z.string().optional() })
    .parse(JSON.parse(await ghRun(['api', `repos/${repository}`], undefined, LOOK_MS)))
  return !answer.private && (answer.visibility ?? 'public') === 'public'
}

/** Read the named remote, never infer a GitHub repository from the working directory. */
export async function destinationRepository(repository: string, destination: { remote: string }): Promise<string> {
  // Read the configured URL before git's insteadOf rewriting (also permits a local transport in tests).
  const url = (await git(repository, ['config', '--get', `remote.${destination.remote}.url`])).trim()
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)\/?$/.exec(url)
  if (!match) throw new Error(`remote ${destination.remote} has no supported GitHub repository URL`)
  return `${match[1]}/${match[2]!.replace(/\.git$/, '')}`
}

/** `gh` lists by the name of the branch alone, the newest 30 unless told: pull requests from other repositories are listed too, and do not count. */
export async function findPullRequest(repository: string, branch: string, base: string): Promise<PullRequest | undefined> {
  const listed = z
    .array(prSchema.extend({ isCrossRepository: z.boolean() }))
    .parse(JSON.parse(await gh(['list', '--repo', repository, '--head', branch, '--state', 'all', '--limit', '1000', '--json', `${fields},isCrossRepository`])))
  const prs = listed.filter((pr) => !pr.isCrossRepository)
  if (prs.length > 1) throw new Error(`more than one pull request has head ${branch}; publishing stopped`)
  const pr = prs[0]
  if (pr && pr.headRefName !== branch) throw new Error(`the git host returned another head for ${branch}`)
  if (pr && pr.baseRefName !== base) throw new Error(`pull request ${pr.url} targets base ${pr.baseRefName}, not recorded base ${base}`)
  return pr
}

export async function readPullRequest(repository: string, number: number, comments = false): Promise<PullRequest> {
  return prSchema.parse(JSON.parse(await gh(['view', String(number), '--repo', repository, '--json', `${fields}${comments ? ',comments' : ''}`])))
}

/** A check run has `status` and `conclusion`; a commit status has `context` and `state`. */
const checkSchema = z.object({
  name: z.string().nullish(),
  workflowName: z.string().nullish(),
  context: z.string().nullish(),
  status: z.string().nullish(),
  conclusion: z.string().nullish(),
  state: z.string().nullish(),
  startedAt: z.string().nullish(),
  detailsUrl: z.string().nullish(),
})
const openSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    title: z.string(),
    url: z.string(),
    isDraft: z.boolean(),
    statusCheckRollup: z.array(checkSchema).nullable(),
  }),
)
const READ = 101
export interface OpenPullRequest {
  number: number
  title: string
  url: string
  draft: boolean
  checks: 'passed' | 'failing' | 'pending' | 'none'
}

const nameOf = (check: z.infer<typeof checkSchema>) => `${check.workflowName ?? ''}/${check.name ?? check.context}`
const outcomeOf = (check: z.infer<typeof checkSchema>) => check.conclusion || check.state || 'PENDING'
const unfinished = (check: z.infer<typeof checkSchema>) => ['PENDING', 'EXPECTED'].includes(outcomeOf(check))

/**
 * What the checks of a head say together. Of a check that was run again, the attempt that has not finished counts, else the
 * one started last: gh gives a queued one no start time, or the zero date. A check of another run of its workflow, as for
 * another event, counts too, so that one that passed hides none that failed; a cancelled one does not when a later one took its place.
 */
function checksOf(rollup: z.infer<typeof checkSchema>[]): OpenPullRequest['checks'] {
  const latest = new Map<string, z.infer<typeof checkSchema>>()
  for (const check of rollup) {
    const name = `${nameOf(check)}/${/\/actions\/runs\/(\d+)\//.exec(check.detailsUrl ?? '')?.[1]}`
    const other = latest.get(name)
    if (!other || (unfinished(check) === unfinished(other) ? (check.startedAt ?? '') >= (other.startedAt ?? '') : unfinished(check))) latest.set(name, check)
  }
  const all = [...latest.values()]
  const replaced = (check: (typeof all)[number]) =>
    outcomeOf(check) === 'CANCELLED' &&
    all.some((other) => nameOf(other) === nameOf(check) && (unfinished(other) || (other.startedAt ?? '') > (check.startedAt ?? '')))
  const outcomes = all.filter((check) => !replaced(check)).map(outcomeOf)
  if (outcomes.some((outcome) => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(outcome))) return 'failing'
  if (outcomes.some((outcome) => !['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(outcome))) return 'pending'
  return outcomes.length === 0 ? 'none' : 'passed'
}

/** The newest 101 open pull requests of a repository, by one `gh` call that has 10 seconds: with 101, `more` may be open than were read. */
export async function openPullRequests(repository: string): Promise<{ read: OpenPullRequest[]; more: boolean }> {
  const answer = await ghRun(
    ['pr', 'list', '--repo', repository, '--state', 'open', '--limit', String(READ), '--json', 'number,title,url,isDraft,statusCheckRollup'],
    undefined,
    10_000,
  )
  const read = openSchema
    .parse(JSON.parse(answer))
    .map(({ number, title, url, isDraft, statusCheckRollup }) => ({ number, title, url, draft: isDraft, checks: checksOf(statusCheckRollup ?? []) }))
  return { read, more: read.length === READ }
}

const statesSchema = z.object({
  data: z.object({
    repository: z.record(
      z.string(),
      z
        .object({ state: z.enum(['OPEN', 'CLOSED', 'MERGED']), mergedAt: z.string().nullable(), mergeCommit: z.object({ oid: z.string() }).nullable() })
        .nullable(),
    ),
  }),
})
export interface PullRequestState {
  state: 'open' | 'closed' | 'merged'
  mergedAt?: string
  commit?: string
}

/** The state of each of these pull requests of a repository, by one `gh` call that has 10 seconds. A number that names none is left out. */
export async function pullRequestStates(repository: string, numbers: readonly number[]): Promise<Map<number, PullRequestState>> {
  const [owner, name] = repository.split('/')
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((number) => `p${number}: pullRequest(number: ${number}) { state mergedAt mergeCommit { oid } }`).join(' ')} } }`
  let refusal: unknown
  // `gh` prints what was found also when a number names no pull request, and then exits 1.
  const answer = await ghRun(['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `query=${query}`], undefined, 10_000).catch(
    (error: Error & { stdout?: string }) => {
      refusal = error
      return error.stdout || 'null'
    },
  )
  let read
  try {
    read = statesSchema.parse(JSON.parse(answer)).data.repository
  } catch (error) {
    throw refusal ?? error
  }
  return new Map(
    numbers.flatMap((number) => {
      const one = read[`p${number}`]
      return one
        ? [
            [
              number,
              {
                state: one.state.toLowerCase() as PullRequestState['state'],
                ...(one.mergedAt === null ? {} : { mergedAt: one.mergedAt }),
                ...(one.mergeCommit === null ? {} : { commit: one.mergeCommit.oid }),
              },
            ] as const,
          ]
        : []
    }),
  )
}

async function withBody<T>(body: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'system-publication-'))
  try {
    const file = join(dir, 'body.md')
    writeFileSync(file, body, { mode: 0o600 })
    return await use(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const OUTSIDE = '[path outside repository]'

/** A path under the machine's home or temporary directory, or under one of `more`, becomes `[path outside repository]`; every other path is left as written. */
export function machinePaths(text: string, more: readonly string[] = []): string {
  for (const machine of [...more, homedir(), tmpdir()]) {
    if (machine.length <= 1) continue
    const escaped = machine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp(`(?<![\\w.~-])${escaped}(?![\\w.-])[^\\s"'\`<>)\\]},;|*]*`, 'g'), OUTSIDE)
  }
  return text
}

/** The rest of the word of a path, without the marks and the punctuation at its end. */
const WORD = /[^\s"'`<>)\],}|]*[^\s"'`<>)\],}|*_~.:;!?]/.source

/**
 * Each absolute path with what stands before it, as `plain` or `before`, and each stretch that holds none, with neither. A
 * slash after a letter, a digit or one of `.~-)]}@` goes on a path, so it begins none. One after `<` may end a tag, and
 * `2>/dev/null` stays readable.
 */
const PATHS = new RegExp(
  [
    /(?<plain>^|[\s"'`(=:\[])\/(?!\/)[^\s"'`<>\)\],}]+/,
    // An address with `//`, up to a path given in it as a value, and the braces of `packages/work{,/tests}`.
    /\/\/(?:(?![=:]\/(?!\/))[^\s"'`<>|()\[\]])*|\{,[^\s{}"'`(=:\[]*\}/,
    new RegExp(
      `(?<before>${[
        /[,;|{&“‘«„—–]/,
        // An element, told by its closing tag from a name to fill in, as in `releases/<commit>/x`. Its attributes can hold paths of their own, so the tag is only looked at.
        /(?<=<(?<tag>[A-Za-z]\w*)(?:\s[^<>]*)?>)(?=\/[^<>]*<\/\k<tag>\s*>)/,
        // Emphasis, but not a glob: `**/dir/**` shows itself in its first name, any other by an opening backtick right before it.
        /(?<![\w/.)\]}\\*~-])(?!\*{1,2}\/(?:[^\s/*]+\/\*|(?<=(?:^|[\s(\[])`+\*+\/)))(?:[*_]|~~)+/,
      ]
        .map(({ source }) => source)
        .join('|')})\\/(?![/*])${WORD}`,
    ),
  ]
    .map(({ source }) => source)
    .join('|'),
  'gm',
)

/** Right after a directory's name: what follows in the same word has no letter or digit, so it is punctuation and not more of the name. */
const NAME_ENDS = /(?![^\s"'`<>()[\]{},;:|*!?&=/\\–—“”‘’«»„…]*[\p{L}\p{N}])/u.source

/** The one rule for paths in published text: a path under the repository or under a working directory named by an Attempt's prompt becomes the path in the repository; one beside such a directory, whose name goes on, and any other absolute path (`PATHS`) becomes `[path outside repository]`. */
export function repositoryPaths(text: string, prompts: string[], repository?: string): string {
  const roots = [repository, ...prompts.map((prompt) => /^Your working directory is (\/.+)\.$/m.exec(prompt)?.[1])]
    .filter((root): root is string => Boolean(root))
    .sort((a, b) => b.length - a.length)
  for (const root of roots) text = text.replaceAll(`${root}${sep}`, '').replace(new RegExp(escaped(root) + NAME_ENDS, 'gu'), '.')
  // What is left of them is a name that goes on: a directory beside it. The rules below would show it after some characters.
  for (const root of roots) text = text.replace(new RegExp(`${escaped(root)}${WORD}`, 'g'), OUTSIDE)
  text = machinePaths(text)
  const shown: string[] = []
  let from = 0
  for (const { 0: found, index, groups } of text.matchAll(PATHS)) {
    const before = groups!.plain ?? groups!.before
    if (before === undefined) continue
    shown.push(text.slice(from, index + before.length))
    from = index + found.length
  }
  return [...shown, text.slice(from)].join(OUTSIDE)
}

/** Each line of the Memory a Work was given, as it stands verbatim in a Worker's text, becomes `[line of the Memory]`. A line counts when, trimmed and without a leading list marker, it has at least 20 characters. A paraphrase is not caught. With `anySpaces` it counts also with other spaces between its words. The lines are made ready once for every text given to what it returns. */
export function withoutMemory(memory?: string, anySpaces = false): (text: string) => string {
  if (!memory) return (text) => text
  const lines = [
    ...new Set(
      memory
        .split('\n')
        .map((line) =>
          line
            .trim()
            .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
            .trim(),
        )
        .filter((line) => line.length >= 20),
    ),
  ]
    .sort((a, b) => b.length - a.length)
    .map((line) => (anySpaces ? new RegExp(line.split(/\s+/).map(escaped).join('\\s+'), 'g') : line))
  return (text) => lines.reduce<string>((shown, line) => shown.replaceAll(line, '[line of the Memory]'), text)
}

/**
 * Task and evidence only: what a reader needs first at the top, the rest folded under Details, and no part with nothing in
 * it. Prompts supply the working-directory mapping, never their Memory. A Task field is rendered unless it could reach past
 * its place, may hold a heading or `fieldsFenced` asks for all of them as written; a Worker's statement is never rendered.
 */
export function publicationBody({ view, admitted }: WorkState, task: Task, prompts: string[], fieldsFenced = false, memory?: string): string {
  const statement = (text: string): string => fenced(wrapped(repositoryPaths(withoutMemory(memory)(text), prompts, admitted.repository)))
  const asWritten = (text: string): boolean => fieldsFenced || !contained(text)
  const fields = Object.entries(admitted.workflow.task ?? {}).filter(([name]) => Object.hasOwn(task, name))
  const field = ([name, { kind }]: (typeof fields)[number]): string => {
    const value = task[name]!
    const text = kind === 'list' ? (value as string[]).map((entry) => `- ${entry}`).join('\n') : String(value)
    return `### ${name[0]!.toUpperCase()}${name.slice(1)}\n\n${asWritten(text) || headed(text) ? fenced(text) : text}`
  }
  const first = fields.filter(([name]) => name === 'goal')
  const others = fields.filter(([name, { kind }]) => name !== 'goal' && name !== 'title' && kind !== 'criteria')
  const criteria = fields.flatMap(([name, { kind }]) => (kind === 'criteria' ? (task[name] as Criterion[]) : []))

  const attempts = view.steps
    .filter((step) => step.kind === 'worker')
    .flatMap((step) => step.attempts.map((attempt) => ({ by: `${step.id}, ${attempt.id}`, attempt })))
  const summaries = attempts.flatMap(({ by, attempt }) => {
    const text = attempt.report?.criteria.length ? attempt.report.reason : (attempt.summary ?? attempt.report?.reason)
    return text?.trim() ? [{ by, text: statement(text) }] : []
  })
  const reports = attempts.flatMap(({ by, attempt }) =>
    attempt.report?.criteria.length ? [{ by, criteria: attempt.report.criteria.map((one) => ({ ...one, status: shownStatus(one.status, view.check) })) }] : [],
  )

  // A cell is one line, and a pipe in it is escaped, also in a code span.
  const cell = (text: string): string => {
    const line = text.trim().replace(/\s*[\r\n]+\s*/g, ' ')
    return (asWritten(line) ? span(line) : line).replaceAll('|', '\\|')
  }
  const status = (id: string): string => reports.flatMap((report) => report.criteria).findLast((one) => one.id === id)?.status ?? 'not reported'
  const table = [
    '| Criterion | Status the Worker reported | Requirement |',
    '| --- | --- | --- |',
    ...criteria.map((c) => `| \`${c.id}\` | ${status(c.id)} | ${cell(c.requirement)} |`),
  ].join('\n')

  const check = view.check
  const workers = attempts.map(({ by, attempt }) => {
    const usage = attempt.usage
    return `- ${by}: ${attempt.worker ?? 'unknown Worker'}${
      usage
        ? [
            usage.inputTokens === undefined ? '' : `; input tokens: ${usage.inputTokens}`,
            usage.outputTokens === undefined ? '' : `; output tokens: ${usage.outputTokens}`,
            usage.durationMs === undefined ? '' : `; ${(usage.durationMs / 60_000).toFixed(1)} min`,
            usage.costUsd === undefined ? '' : `; $${usage.costUsd}`,
          ].join('')
        : ''
    }`
  })
  const record = [
    `Work: \`${view.id}\``,
    `Workflow: ${view.workflow.id}, version ${view.workflow.version}`,
    `Tier: ${view.tier ?? 'standard'}`,
    ...(view.base ? [`Base commit: \`${view.base.commit}\``] : []),
    ...workers,
    ...(check
      ? [
          `Check: ${check.name}, ${check.verdict}`,
          `Commit: \`${check.subject}\``,
          `Command: \`${repositoryPaths(check.run, prompts, admitted.repository)}\``,
          `Duration: ${check.durationMs / 1000} s`,
          `Exit status: ${check.exitCode}; timed out: ${check.timedOut}`,
          ...(check.stdout ? [`Stdout: \`${check.stdout}\``] : []),
          ...(check.stderr ? [`Stderr: \`${check.stderr}\``] : []),
        ]
      : []),
  ]
  const recorded = ['Workflow', ...(view.base ? ['base commit'] : []), ...(workers.length ? ['Attempts'] : []), ...(check ? ['Check'] : [])]

  const section = (heading: string, parts: string[]): string[] => (parts.length ? [`## ${heading}`, ...parts] : [])
  const folded = (summary: string, parts: string[]): string[] => (parts.length ? [`<details>\n<summary>${summary}</summary>`, ...parts, '</details>'] : [])
  // Which Attempt says it, where more than one says something.
  const said = (by: string, all: unknown[]): string => (all.length > 1 ? ` (${by})` : '')
  return (
    [
      `System Host: Work ${view.id}`,
      ...(fieldsFenced ? [fieldsShownAsWritten] : []),
      ...section('What changes', [
        ...first.map(field),
        ...summaries.flatMap(({ by, text }) => ["### Worker's summary", `The Worker's own statement, not a Verdict.${said(by, summaries)}`, text]),
      ]),
      ...section('Acceptance criteria', criteria.length ? [table] : []),
      ...section(
        'Check',
        check ? [`**${check.name}** — ${check.verdict} on commit \`${check.subject}\` in ${(check.durationMs / 60_000).toFixed(1)} min`] : [],
      ),
      ...section('Details', [
        ...folded(`The other fields of the Task: ${others.map(([name]) => name).join(', ')}`, others.map(field)),
        ...folded(
          "The Worker's evidence for each criterion",
          reports.flatMap(({ by, criteria }) => [
            `The Worker's own statement, not a Verdict.${said(by, reports)}`,
            ...criteria.map((c) => `\`${c.id}\` — ${c.status}\n\n${statement(c.evidence)}`),
          ]),
        ),
        ...folded(`The record of the Work: ${recorded.join(', ')}`, record),
      ]),
    ].join('\n\n') + '\n'
  )
}

/** Values stay in this closure, never in the Work record or a diagnostic. */
export async function publicationGuard(workers: readonly Worker[]): Promise<(text: string, location: string) => void> {
  const logins = await Promise.all(
    workers.map(async (worker) => ({ ref: worker.ref, values: ((await worker.secrets?.()) ?? []).filter((value) => value.length >= 20) })),
  )
  // A value that holds a space is found also where a line was broken at it.
  const flat = (text: string) => text.replaceAll('\n', ' ')
  return (text, location) => {
    const whole = flat(text)
    for (const { ref, values } of logins) {
      if (values.some((value) => whole.includes(flat(value))))
        throw new Refused(`${location} holds a credential of Worker ${ref}; replace that credential before publishing`)
    }
  }
}

/**
 * The commits among the tips of the branches and tags that the push URL has now. A tip this repository lacks is
 * fetched, without moving or removing a ref, so the commits behind it are known to be held. All are when a commit behind
 * one is lacking: a fetch of another Work that is halfway can have put a tip in place before them, and git takes what it
 * cannot reach from there for not held. When that fetch fails and every tip is here, as with a local ref to a missing
 * object, the look goes on: it then reads too much at most, never too little. The user's prune settings are turned off:
 * with them a fetch deletes each tag that only the local repository has.
 */
async function heldCommits(repository: string, url: string): Promise<string[]> {
  const tips = (await remoteGit(repository, ['ls-remote', '--heads', '--tags', '--', url]))
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t') as [string, string])
  const types = async () =>
    (await git(repository, ['cat-file', '--batch-check=%(objecttype)'], asPushed, { input: tips.map(([oid]) => `${oid}\n`).join('') })).split('\n')
  let found = await types()
  const commits = () => tips.filter((_, index) => found[index] === 'commit').map(([oid]) => oid)
  // Only commits are walked, and none behind a local ref: git moves a ref once all behind it is there.
  const whole = await git(repository, ['rev-list', '--quiet', '--stdin', '--not', '--all'], asPushed, {
    input: commits()
      .map((oid) => `${oid}\n`)
      .join(''),
  }).then(
    () => true,
    () => false,
  )
  const lacking = tips.filter(([, ref], index) => (!whole || found[index]!.endsWith(' missing')) && !ref.endsWith('^{}')).map(([, ref]) => `${ref}\n`)
  if (lacking.length) {
    await remoteGit(
      repository,
      ['fetch', '--no-tags', '--no-prune', '--no-prune-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--refmap=', '--stdin', '--', url],
      { input: lacking.join('') },
    ).catch(() => undefined)
    found = await types()
    if (found.some((type) => type.endsWith(' missing'))) throw new Error('a tip of the destination is missing')
  }
  return commits()
}

/** The most the look before a push reads of one answer of git. Taking twice as much apart, in very short lines, holds the Host for 20 seconds and needs more than 3 GB of memory. */
const LOOK_MIB = 32

/** A replacement ref changes what git shows, not what a push sends. */
export const asPushed = { GIT_NO_REPLACE_OBJECTS: '1' }

/** What a log shows of each commit: its parents, and once for each parent the texts of the diff by file. */
type Shown = Map<string, { parents: number; diffs: Map<string, string[]>[] }>

/** Begin the diff of a commit from its header, `<commit> <parents>`: a merge has one header for each parent it differs from. */
function begin(shown: Shown, header: string): Map<string, string[]> {
  const [id, ...parents] = header.split(' ').filter(Boolean) as [string, ...string[]]
  const commit = shown.get(id) ?? { parents: parents.length, diffs: [] }
  const diff = new Map<string, string[]>()
  shown.set(id, commit)
  commit.diffs.push(diff)
  return diff
}

/** The lines the commits of a log with patches add, and their file headers. The log has the whole of each binary file as text. */
function addedLines(log: string): Shown {
  const shown: Shown = new Map()
  let diff = new Map<string, string[]>()
  let file = ''
  for (const line of log.split('\n')) {
    if (line.startsWith('\x01')) diff = begin(shown, line.slice(1))
    else if (line.startsWith('diff --')) file = line
    else if (line.startsWith('+')) {
      const lines = diff.get(file)
      // Appended in place: a copy for each line takes time that grows with the square of a long file.
      if (lines) lines.push(line.slice(1))
      else diff.set(file, [line.slice(1)])
    }
  }
  return shown
}

/** The names the commits of a log add, exactly as the trees hold them: a header, then a status and a name in turn, each ended by a NUL. */
function addedNames(log: string): Shown {
  const shown: Shown = new Map()
  let diff = new Map<string, string[]>()
  const parts = log.split('\0')
  for (let at = 0; at < parts.length; at++) {
    // The first status after a header stands on a line of its own.
    const part = parts[at]!.replace(/^\n/, '')
    if (part.startsWith('\x01')) diff = begin(shown, part.slice(1))
    else if (part) {
      const name = parts[++at]!
      if (part === 'A') diff.set(name, [name])
    }
  }
  return shown
}

/** What is new with these commits: of a merge, only what it adds against every parent is its own. */
function ownOf(shown: Shown): string {
  return [...shown.values()]
    .flatMap(({ parents, diffs: [first, ...others] }) => {
      // A merge that is the same as one parent has no diff against it, and nothing of its own.
      if (others.length + 1 < parents) return []
      return [...first!].flatMap(([name, texts]) =>
        others.reduce((kept, other) => {
          const added = new Set(other.get(name))
          return kept.filter((text) => added.has(text))
        }, texts),
      )
    })
    .join('\n')
}

/**
 * Read what the push sends: each commit that the destination does not hold, every added line as text, including binary
 * files, the name of every added file, and the whole commit object with its author, committer and message. Each answer of
 * git must show every commit of the range. Failures never echo git's output.
 */
async function inspectCandidate(work: WorkState, guard: (text: string, location: string) => void): Promise<void> {
  const repository = work.admitted.repository!
  const head = work.view.candidate!.commit
  const ranges: string[] = []
  try {
    const urls = (await git(repository, ['remote', 'get-url', '--push', '--all', work.admitted.destination!.remote])).split('\n').filter(Boolean)
    for (const url of urls) ranges.push([head, ...(await heldCommits(repository, url)).map((commit) => `^${commit}`)].join('\n') + '\n')
  } catch {
    throw new Error('which commits the destination holds could not be read; publication refused')
  }
  for (const input of ranges) {
    const unreadable = new Error('the candidate diff or commit messages could not be read; publication refused')
    const read = (args: string[], sent = input) =>
      git(repository, args, asPushed, { input: sent, maxBytes: LOOK_MIB * 1024 * 1024 }).catch((error: unknown) => {
        throw error instanceof GitError && error.tooLarge
          ? new Refused(`the change is larger than the ${LOOK_MIB} MiB the Host looks through before a push; publication refused`)
          : unreadable
      })
    // The encoding is named: a setting of the user's may ask for one in which nothing below is found.
    const log = (args: string[]) => read(['log', '--no-show-signature', '--no-color', '--encoding=UTF-8', ...args, '--stdin'])
    const diffs = ['--format=%x01%H %P', '--root', '--diff-merges=separate', '--no-renames']
    // `rev-list` prints the bare IDs, whatever the settings of a log are.
    const ids = (await read(['rev-list', '--stdin'])).split('\n').filter(Boolean)
    const whole = (found: { has(id: string): boolean }) => {
      if (!ids.every((id) => found.has(id))) throw unreadable
    }

    const lines = addedLines(await log([...diffs, '-p', '--text', '--no-ext-diff', '--no-textconv', '--submodule=short', '--unified=0']))
    whole(lines)
    guard(ownOf(lines), "the candidate's changes")
    const names = addedNames(await log([...diffs, '--name-status', '--ignore-submodules=none', '-z']))
    whole(names)
    guard(ownOf(names), 'the name of a file')
    // As the push sends them, then decoded: a commit may declare an encoding, true or not.
    const objects = await read(['cat-file', '--batch'], ids.map((id) => `${id}\n`).join(''))
    whole(new Set([...objects.matchAll(/^([0-9a-f]+) commit \d+$/gm)].map((match) => match[1]!)))
    guard(objects, 'a commit message, author or committer')
    const decoded = await log(['--format=%x01%H%n%an <%ae>%n%cn <%ce>%n%B'])
    whole(new Set([...decoded.matchAll(/^\x01([0-9a-f]+)$/gm)].map((match) => match[1]!)))
    guard(decoded, 'a commit message, author or committer')
  }
}

/** Whether the pull request was merged with this commit in it: its head, which others may have added to, is fetched by its ID, because the branch may be gone. */
async function mergedWith(repository: string, remote: string, pr: PullRequest, commit: string): Promise<boolean> {
  if (pr.state !== 'MERGED') return false
  await fetchCommit(repository, remote, pr.headRefOid)
  return git(repository, ['merge-base', '--is-ancestor', commit, pr.headRefOid]).then(
    () => true,
    () => false,
  )
}

/** Refuse a repair whose commit was pushed and whose pull request, as it is now, was closed or was merged without that commit. */
export async function refuseLeftOut(repository: string, remote: string, pr: PullRequest, pushed: string): Promise<void> {
  if (pr.state === 'CLOSED') throw new Refused(`pull request ${pr.url} is closed, not merged; the commit ${pushed} was pushed to its branch`)
  if (pr.state !== 'OPEN' && !(await mergedWith(repository, remote, pr, pushed)))
    throw new Refused(`pull request ${pr.url} is merged, and the pushed commit ${pushed} is not in it; a new Work is needed`)
}

/** Push the candidate, then open its draft pull request. That of a repair goes `into` the pull request it repairs, where `comment` names it. */
export async function publishCandidate(
  work: WorkState,
  repository: string,
  body: (fieldsFenced: boolean) => string,
  title: string,
  guard: (text: string, location: string) => void,
  comment: () => Promise<{ comment: string; reason?: string }>,
  into?: { branch: string; number: number },
): Promise<Omit<Outcome, 'at'> & { refused?: boolean }> {
  const { view, admitted } = work
  const destination = admitted.destination!
  const branch = into?.branch ?? view.integration.branch!
  let pushed: string | undefined
  let pr: PullRequest | undefined
  try {
    pr = await findPullRequest(repository, branch, destination.base)
    await inspectCandidate(work, guard)
    guard(title, 'the title')
    // The whole, though a long one is cut before it is posted: a cut could leave a part of a login value.
    guard(body(false), "the Task or Worker's statement")
    guard(body(true), "the Task or Worker's statement")
    if (pr && pr.state !== 'OPEN' && (into || !(await mergedWith(admitted.repository!, destination.remote, pr, view.candidate!.commit))))
      throw new Refused(notReplaced(pr))
    if (!into && pr) return { outcome: 'found', number: pr.number, url: pr.url }
    if (into) {
      if (!pr || pr.number !== into.number) throw new Error('the repair has no matching open pull request')
      const current = await readPullRequest(repository, pr.number)
      if (current.state !== 'OPEN') throw new Refused(`pull request ${pr.url} is ${current.state.toLowerCase()}; a new repair is needed`)
    }
    try {
      // The branch must still be at the commit the repair started from. The candidate is that commit or one commit on it, so what the lease allows is a fast-forward.
      const lease = into ? [`--force-with-lease=refs/heads/${branch}:${view.candidate!.parent ?? view.candidate!.commit}`] : []
      await remoteGit(admitted.repository!, [
        'push',
        '--no-follow-tags',
        '--no-recurse-submodules',
        ...lease,
        '--',
        destination.remote,
        `${view.candidate!.commit}:refs/heads/${branch}`,
      ])
    } catch (error) {
      const said = error instanceof GitError ? error.stderr : ''
      // git says `[rejected]` of a branch at another commit, and `[remote rejected]` of a git host that fails too.
      const failure = (why: string) => new (said.includes('[rejected]') ? Refused : Error)(why)
      if (!into || !/\[rejected\]|non-fast-forward|fetch first/.test(said)) throw failure(message(error))
      // An earlier try may have pushed it, and others may have added to it since.
      const tip = await fetchBranch(admitted.repository!, destination.remote, branch).catch((gone: unknown) => {
        // A branch that was deleted has moved too.
        throw gone instanceof GitError && gone.stderr.includes("couldn't find remote ref") ? failure(branchMoved) : gone
      })
      const held = await git(admitted.repository!, ['merge-base', '--is-ancestor', view.candidate!.commit, tip]).then(
        () => true,
        () => false,
      )
      if (!held) throw failure(branchMoved)
    }
    pushed = view.candidate!.commit
    if (into) {
      await refuseLeftOut(admitted.repository!, destination.remote, await readPullRequest(repository, pr!.number), pushed)
      const { comment: posted, reason } = await comment()
      return { outcome: 'found', commit: pushed, number: pr!.number, url: pr!.url, comment: posted, ...(reason === undefined ? {} : { reason }) }
    }
    const opening = `System Host: Work ${view.id}`
    const note = `This text is longer than a pull request holds: what follows is its beginning, and the whole is in the record: \`system work show --work ${view.id}\`.`
    const cut = (fieldsFenced: boolean) => shortened(opening, body(fieldsFenced).slice(opening.length + 2), note)
    const posting = await chosen(repository, cut(false), () => cut(true))
    await withBody(posting, (file) =>
      gh(['create', '--repo', repository, '--head', branch, '--base', destination.base, '--draft', '--title', title, '--body-file', file]),
    )
    // Read back the identity. If this answer is lost, the next try finds the same PR before creating anything.
    pr = await findPullRequest(repository, branch, destination.base)
    if (!pr) throw new Error('the git host did not return the created pull request')
    return { outcome: 'opened', commit: pushed, number: pr.number, url: pr.url }
  } catch (error) {
    return {
      outcome: 'failed',
      reason: message(error),
      refused: error instanceof Refused,
      ...(pushed ? { commit: pushed } : {}),
      ...(pr ? { number: pr.number, url: pr.url } : {}),
    }
  }
}

/** The longest body or comment the git host takes, in characters. */
const HOST_LIMIT = 65_536
/** The longest one the Host makes: a fence and the inert mentions of a comment add to it. */
const POST_LIMIT = 60_000

/** A text under its head. One that is too long to post is cut at the end of a line, with the note before it. */
function shortened(head: string, text: string, note: string): string {
  if (head.length + 2 + text.length <= POST_LIMIT) return `${head}\n\n${text}`
  const kept = text.slice(0, Math.max(POST_LIMIT - head.length - note.length - 4, 0))
  return `${head}\n\n${note}\n\n${kept.slice(0, Math.max(kept.lastIndexOf('\n'), 0))}`
}

/** The comment of a research Work on its round's pull request: the first line that finds it again, then a note when all reports are by one provider, the Artifact IDs that lead back to the store, then the result as stored, with the lines of the Memory and then the machine's paths replaced: a line that holds a path is found only as it was written. */
export function roundComment(state: WorkState, title: string, result: { id: string; text: string }, memory?: string): { line: string; text: string } {
  const { view } = state
  const clean = (text: string) => machinePaths(withoutMemory(memory)(text))
  const line = `System Host: research Work ${view.id} (research version ${view.workflow.version})`
  const outputs = view.steps.flatMap((step) => {
    const attempt = step.attempts.findLast((one) => one.status === 'succeeded' && one.output !== undefined)
    return attempt
      ? [
          `- ${step.id} (${[attempt.worker ?? 'unknown Worker', attempt.model].filter(Boolean).join(', ')}): \`${attempt.output}\`${step.writer === undefined || step.writer === attempt.worker ? '' : `, for the report by ${step.writer}`}`,
        ]
      : []
  })
  const head = [
    `**${clean(title)}**`,
    ...oneProvider(state).map((note) => `**Note:** ${note}.`),
    ['', `- Task: \`${view.task}\``, ...outputs, `- Result: \`${result.id}\``].join('\n').trimStart(),
    `Open them on the Host that ran the Work: \`system work show --work ${view.id}\` and \`system artifact read --artifact <Artifact ID>\`.`,
  ].join('\n\n')
  const note = `The result is longer than a comment holds: what follows is its beginning, and the whole is in the result Artifact ${result.id}.`
  return { line, text: shortened(`${line}\n\n${head}`, clean(result.text).trim(), note).slice(line.length + 2) }
}
