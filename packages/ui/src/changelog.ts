/**
 * Tells what each release brought and what comes next, from the line `Changelog: <sentence>` in the texts of pull requests.
 * It only reads GitHub, with `gh`. What `gh` says of a failure can hold a login or a path, so only its HTTP status is told.
 */
import { spawn } from 'node:child_process'
import { writeSync } from 'node:fs'
import { CHANGELOG_REPOSITORY } from './changelog-read.ts'

const USAGE = 'usage: changelog [--limit <seconds>] <owner/name>, such as example/shop'
const BASE = 'dev'
/** The seconds the whole command may take, when `--limit` names no other. */
const SECONDS = 120
/** The most a timer of Node holds. */
const TIMER_MS = 2 ** 31 - 1
/** The most MiB one answer may have: 100 texts of the longest that GitHub takes fit. */
const OUTPUT = 32
/** How many releases are told. */
const RELEASES = 5
/** The rows of one page, and how many pages of pull requests are read. */
const ROWS = 100
const PAGES = 10
/** The longest sentence, in characters. */
const SENTENCE = 200

interface Line {
  sentence: string
  number: number
  url: string
  time: string
}
export interface Part {
  lines: Line[]
  inside: { title: string; number: number; url: string }[]
}
export interface Release extends Part {
  number: number
  commit: string
  time: string
}
export interface Told {
  next: Part
  releases: Release[]
  /** How many releases before these are not told. */
  older: number
  /** How many commits of `dev` in what is told have no pull request among those read. */
  unread: number
}

type Move = Record<'activity_type' | 'timestamp' | 'before' | 'after', string>
type Pull = Record<'title' | 'html_url', string> & Record<'body' | 'merged_at' | 'merge_commit_sha', string | null> & { number: number }

/** The sentence of the first `Changelog:` line of a text that has one. */
function sentenceOf(text: string): string | undefined {
  for (const line of text.split('\n')) {
    const sentence = /^\s*(?:-\s+)?Changelog:(.*)/.exec(line.replaceAll('**', ''))?.[1]?.trim()
    // Whoever writes that there is none has no line.
    if (!sentence || /^none\.?$/i.test(sentence)) continue
    const characters = [...sentence]
    return characters.length > SENTENCE ? `${characters.slice(0, SENTENCE - 1).join('')}…` : sentence
  }
  return undefined
}

/** The process group of the `gh` that runs now. */
let group: number | undefined
function end(): void {
  try {
    if (group) process.kill(-group, 'SIGKILL')
  } catch {
    // Nothing of the group runs any more.
  }
}

/** What `gh api` prints. It has ended, and its group has been killed, when this settles. */
function get(step: string, args: string[], deadline: number, seconds: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', ['api', '--method', 'GET', ...args], {
      cwd: '/',
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    })
    group = child.pid
    const out: Buffer[] = []
    let err = ''
    let size = 0
    let stopped: Error | undefined
    const stop = (why: string) => {
      stopped ??= new Error(`${step} ${why}`)
      end()
      // A process that left the group may hold a pipe open.
      child.stdout?.destroy()
      child.stderr?.destroy()
    }
    const timer = setTimeout(() => stop(`did not end within the ${seconds} s of the command`), Math.max(0, deadline - Date.now()))
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      reject(new Error(`${step} failed: gh could not start (${error.code})`))
    })
    // Without a file descriptor to spare the child has no pipes, and its error is all there is.
    child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > OUTPUT * 1024 * 1024) stop(`gave more than ${OUTPUT} MiB`)
      else out.push(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      err = (err + chunk).slice(-1000)
    })
    child.on('exit', end)
    child.on('close', (status) => {
      clearTimeout(timer)
      group = undefined
      if (stopped) reject(stopped)
      else if (status !== 0) reject(new Error(`${step} failed: ${/HTTP \d{3}/.exec(err)?.[0] ?? `gh ended with status ${status}`}`))
      else resolve(Buffer.concat(out).toString())
    })
  })
}

/** The rows of an answer that is whole and has these texts in each. */
function rowsOf<Row>(step: string, answer: string, texts: (keyof Row & string)[], more: (row: Row) => boolean = () => true): Row[] {
  try {
    const rows = JSON.parse(answer) as Row[]
    if (rows.every((row) => texts.every((name) => typeof row[name] === 'string') && more(row))) return rows
  } catch {}
  throw new Error(`${step} gave no whole answer`)
}

async function read(repository: string, seconds: number, progress: { step: string }): Promise<Told> {
  const deadline = Date.now() + seconds * 1000
  const ask = (step: string, path: string, ...flags: string[]) => {
    progress.step = step
    return get(step, [`repos/${repository}/${path}`, ...flags], deadline, seconds)
  }

  // Its pages have no number, so `gh` follows them: one row on each line.
  const activity = 'the read of the releases'
  const entries = (await ask(activity, `activity?ref=refs/heads/main&per_page=${ROWS}`, '--paginate', '--jq', '.[] | @json')).trim().split('\n').join(',')
  const moves = rowsOf<Move>(activity, `[${entries}]`, ['activity_type', 'timestamp', 'before', 'after'])
  // A release has its number from the start of `main`.
  if (moves.pop()?.activity_type !== 'branch_creation') throw new Error(`${activity} gave no whole answer`)
  const told = moves.slice(0, RELEASES)
  const start = told.at(-1)?.before

  /** The commits of `dev`, newest first, at least to `start`. One that arrives meanwhile moves the others to a later page. */
  const commits: string[] = []
  const wanted = told.length ? [...told.map((move) => move.after), start!] : []
  for (let page = 1, more = true; more && !(start && wanted.every((commit) => commits.includes(commit))); page++) {
    const step = `the read of the commits of ${BASE}`
    const rows = rowsOf<{ sha: string }>(step, await ask(step, `commits?sha=${BASE}&per_page=${ROWS}&page=${page}`), ['sha'])
    for (const { sha } of rows) if (!commits.includes(sha)) commits.push(sha)
    more = rows.length === ROWS
  }
  const astray = wanted.find((commit) => !commits.includes(commit))
  if (astray) throw new Error(`the commit ${astray} of main is not on ${BASE}`)
  if (start) commits.length = commits.indexOf(start)

  const pulls = new Map<string | null, Pull>()
  for (let page = 1, more = true; more && page <= PAGES && !commits.every((commit) => pulls.has(commit)); page++) {
    const step = 'the read of the pull requests'
    const rows = rowsOf<Pull>(
      step,
      await ask(step, `pulls?state=closed&base=${BASE}&sort=updated&direction=desc&per_page=${ROWS}&page=${page}`),
      ['title', 'html_url'],
      (row) => typeof row.number === 'number' && [row.body, row.merged_at, row.merge_commit_sha].every((one) => one === null || typeof one === 'string'),
    )
    for (const row of rows) if (row.merged_at) pulls.set(row.merge_commit_sha, row)
    more = rows.length === ROWS
  }

  const next: Part = { lines: [], inside: [] }
  const releases = told.map((move, at): Release => ({ number: moves.length - at, commit: move.after, time: move.timestamp, lines: [], inside: [] }))
  let unread = 0
  commits.forEach((commit, at) => {
    const pull = pulls.get(commit)
    if (!pull) return void unread++
    const { title, number, html_url: url } = pull
    const part = releases.findLast((release) => commits.indexOf(release.commit) <= at) ?? next
    const sentence = sentenceOf(pull.body ?? '')
    if (sentence) part.lines.push({ sentence, number, url, time: pull.merged_at! })
    else part.inside.push({ title, number, url })
  })
  return { next, releases, older: moves.length - told.length, unread }
}

/** One line of answer on standard output. The exit status is 0 when `ok`. */
export async function changelog(args: string[]): Promise<number> {
  const progress = { step: 'the start' }
  // Written at once, so that an exit cannot cut it.
  const tell = (reply: ({ ok: true } & Told) | { ok: false; reason: string }) => {
    try {
      writeSync(1, `${JSON.stringify(reply)}\n`)
    } catch {}
  }
  process.on('exit', end)
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
    process.on(signal, () => {
      tell({ ok: false, reason: `stopped by ${signal} during ${progress.step}` })
      process.exit(1)
    })
  try {
    const seconds = args[0] === '--limit' ? Number(args[1]) : SECONDS
    const [repository = '', ...rest] = args[0] === '--limit' ? args.slice(2) : args
    if (rest.length || !(seconds > 0 && seconds * 1000 <= TIMER_MS) || !CHANGELOG_REPOSITORY.test(repository)) throw new Error(USAGE)
    tell({ ok: true, ...(await read(repository, seconds, progress)) })
    return 0
  } catch (error) {
    tell({ ok: false, reason: (error as Error).message })
    return 1
  }
}
