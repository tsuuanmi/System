/**
 * What the page shows, made from the answers of a Host. A pure function: it asks nothing and keeps nothing.
 * A failed `status` means System could not be read; any other operation that failed leaves its part empty and adds one
 * line to `unknown`, because an older Host lacks some operations.
 */
import type { OperationName, Result } from '@system/api'
import type { Named, Names } from './names.ts'

/** The answer to one operation, or why there is none. */
export type Answer<N extends OperationName> = { result: Result<N> } | { failed: string }

export interface Answers {
  status: Answer<'status'>
  host: Answer<'host.status'>
  workers: Answer<'worker.list'>
  research: Answer<'research.list'>
  works: Answer<'work.list'>
  /** `work.show` of running Works, with the ID each was asked for. */
  shown: [id: string, answer: Answer<'work.show'>][]
  /** What the operator's names file holds; absent when none was given. */
  names?: Names
}

/** The runtimes whose Workers are programs of the Host, not Accounts. */
const PROGRAMS = ['citations', 'engineering']

export function view(answers: Answers) {
  if ('failed' in answers.status) throw new Error(answers.status.failed)
  const status = answers.status.result
  const unknown: string[] = []
  const got = <N extends OperationName>(name: string, answer: Answer<N>): Result<N> | undefined => {
    if ('result' in answer) return answer.result
    unknown.push(`${name}: ${answer.failed}`)
  }
  const host = got('host.status', answers.host)
  const workers = got('worker.list', answers.workers)?.workers ?? []
  const research = got('research.list', answers.research)?.results ?? []
  const works = new Map(got('work.list', answers.works)?.works.map((work) => [work.id, work]))

  /** For each running Work that was shown: the step that runs, whether an Attempt does, and their Workers. */
  const shown = new Map(answers.shown.flatMap(([id, answer]) => {
    const work = got(`work.show ${id}`, answer)
    if (!work) return []
    const running = work.steps.flatMap((step) => step.attempts.filter((attempt) => attempt.status === 'running'))
    return [[id, { step: work.steps.find((step) => step.state === 'running')?.id, busy: running.length > 0, workers: [...new Set(running.flatMap(({ worker }) => worker ?? []))] }] as const]
  }))

  for (const one of status.pullRequests.items) if (one.unknown !== undefined) unknown.push(`pull requests of ${one.repository}: ${one.unknown}`)
  if (status.todo.unknown !== undefined) unknown.push(`work lists: ${status.todo.unknown}`)
  // Notes that do not tell are named here and are nothing asked.
  for (const one of status.operator.asked.items) if (one.unknown !== undefined) unknown.push(`notes of ${one.project}: ${one.unknown}`)
  if (status.operator.asked.unknown !== undefined) unknown.push(`notes: ${status.operator.asked.unknown}`)
  const pulls = status.pullRequests.items.flatMap((one) => (one.open?.items ?? []).map((pull) => ({ repository: one.repository, ...pull })))

  // `status` does not say which repository a Project has, so a number alone is sure only when there is just one.
  const sole = status.pullRequests.items.length === 1 && !status.pullRequests.omitted

  /** The pull requests a `because` names: `#41`, or `owner/name#41` for one of another repository than the Project's. */
  const pullsIn = (because: string) => {
    // Not `item#41`, and not a number that `status` cut, which ends with "…". The page splits a `because` by the same rule.
    const named = new Map([...because.matchAll(/(?<![\w./#-])([\w.-]+\/[\w.-]+)?#(\d+)(?![\d…])/g)].map(([text, repository, number]) => [text, { repository, number: Number(number) }]))
    return [...named].map(([ref, { repository, number }]) => {
      const open = pulls.filter((pull) => pull.number === number && (repository === undefined ? sole : pull.repository === repository))
      return { ref, number, ...(open.length === 1 ? { url: open[0]!.url } : {}) }
    })
  }

  const tasks = status.todo.items.flatMap(({ project, list }) => (list?.items ?? []).map(({ id, title, when, state, because }) => ({
    project, id, title, when, because,
    // Words of the list, not of a Work or a pull request.
    byHand: state === 'waiting' || /^done on [^,]+, says the list/.test(because) || undefined,
    column: state === 'to do' ? 'todo' as const : state !== 'in progress' ? state : because.endsWith('nothing further is linked') ? 'stalled' as const : 'progress' as const,
    workers: [...new Set((because.match(/w-[0-9a-f]{16}/g) ?? []).flatMap((work) => shown.get(work)?.workers ?? []))],
    pulls: pullsIn(because),
  })))

  const signedOutSince = new Map(status.accounts.items.flatMap((one) => (one.signedOutSince === undefined ? [] : [[one.account, one.signedOutSince] as const])))
  const reasonOf = (id: string) => works.get(id)?.reason ?? status.ended.failures.items.find((group) => group.works.items.includes(id))?.reason
  const { asked } = status.operator
  const { submitted, schedules: scheduled } = status.ended
  const named = answers.names && 'result' in answers.names ? answers.names.result : new Map<string, Named>()

  const running = status.running.items.map(({ id, title, project, admittedAt, waiting }) => {
    const read = shown.get(id)
    // A Work that was not read one by one may "wait" for the Worker that runs it: then that is its step and Worker.
    const [, worker, step] = (!read && /^the Worker (?:(\S+) )?on step (\S+)$/.exec(waiting ?? '')) || []
    // Or for the Check by its name, which may be running: only a Work read one by one tells.
    const atCheck = !read && waiting?.startsWith('the Check "')
    return { id, title, project, since: admittedAt, step: atCheck ? 'check' : read?.step ?? step, workers: read?.workers ?? (worker ? [worker] : []), waiting: read?.busy || step || atCheck ? undefined : waiting, atCheck: atCheck || undefined }
  })
  const accounts = workers.filter(({ runtime }) => !PROGRAMS.includes(runtime))
  // A label stands for an Account only: another key of the names file, such as a branch name, rewrites no text.
  const refs = new Set([...accounts.map(({ ref }) => ref), ...signedOutSince.keys(), ...status.operator.signedOut.items.map(({ account }) => account), ...running.flatMap((one) => one.workers)])

  return {
    at: status.at,
    host: {
      ready: status.host.ready,
      release: /^[0-9a-f]{40}$/.test(status.host.release) ? status.host.release.slice(0, 7) : status.host.release,
      problems: problemsOf(status.host),
    },
    projects: [...new Set([...status.todo.items, ...asked.items, ...status.running.items].flatMap(({ project }) => project ?? []))],
    // Questions newest first; after them the items that tell no time, in the order of `status`.
    asked: asked.items.flatMap(askedIn).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')),
    askedLeft: asked.omitted,
    askedUnknown: asked.unknown !== undefined || undefined,
    // A missing file or heading says that nothing is asked there; every other cause may hide a question.
    askedUnread: asked.items.flatMap(({ project, unknown }) => (unknown === undefined || /there is no HANDOFF\.md$|has no heading "/.test(unknown) ? [] : [project])),
    signedOut: status.operator.signedOut.items,
    running,
    runningLeft: status.running.omitted,
    ended: {
      since: status.ended.since,
      succeeded: submitted.succeeded + scheduled.succeeded,
      failed: submitted.failed + scheduled.failed,
      notPublished: submitted.notPublished + scheduled.notPublished,
      reasons: status.ended.failures.items.map(({ reason, count }) => ({ reason, count })),
      latest: status.ended.latest.items.flatMap(({ id, title, project, status: how, endedAt, reason }) => (how === 'succeeded' ? [] : [{ id, title, project, at: endedAt, status: how, reason: reason ?? reasonOf(id) }])),
    },
    tasks,
    tasksLeft: Object.fromEntries(status.todo.items.flatMap(({ project, list }) => (list?.omitted ? [[project, list.omitted]] : []))),
    tasksUnknown: Object.fromEntries(status.todo.items.flatMap((one) => (one.unknown === undefined ? [] : [[one.project, one.unknown]]))),
    accounts: accounts.map(({ ref, state, until, quota, quotaCeilingPercent: ceiling }) => ({
      ref,
      // `status` keeps the time until a sign-in succeeds, so such an Account waits for the operator.
      state: signedOutSince.has(ref) ? 'signed-out' as const : state,
      until,
      signedOutSince: signedOutSince.get(ref),
      email: named.get(ref)?.email,
      resets: named.get(ref)?.resets,
      // Apart from those of the names file, which the server puts on again after an edit of it.
      freeResets: quota?.resets,
      // The percent used at which System gives the Account no new Work; at 100 there is nothing to mark.
      ceiling: ceiling !== undefined && ceiling < 100 ? ceiling : undefined,
      windows: Object.entries(quota?.windows ?? {}).map(([name, { percentUsed, resetsAt }]) => ({ name, used: percentUsed, resetsAt, readAt: quota!.observedAt })),
    })),
    schedules: (host?.schedules ?? []).map(({ name, nextAt, last, reason, trouble }) => {
      const work = last && works.get(last.work)
      return { name, title: work?.title, project: work?.project, nextAt, reason, last: last?.status, troubles: (trouble ?? []).map(({ message }) => message) }
    }),
    results: research.map(({ work, title, project, admittedAt, status, outcome, points, evidence, conclusion }) => ({ id: work, title, project, at: admittedAt, status, outcome, points: points && { found: points.found, asked: points.asked }, evidence, conclusion })),
    pulls: pulls.map(({ repository: _, ...pull }) => pull),
    /** What `status` left out of the open pull requests and of the Projects' task lists. */
    pullsLeft: {
      count: status.pullRequests.items.reduce((sum, one) => sum + (one.open?.omitted ?? 0), 0),
      atLeast: status.pullRequests.omitted > 0 || status.pullRequests.items.some((one) => one.open?.atLeast),
      repositories: status.pullRequests.omitted,
    },
    listsLeft: status.todo.omitted,
    /** Where these are set, an empty list does not say that there is none. */
    listsUnknown: status.todo.unknown !== undefined || undefined,
    schedulesUnknown: 'failed' in answers.host || undefined,
    pullsUnknown: status.pullRequests.items.filter((one) => one.unknown !== undefined).length,
    /** The label of each ref that has one, which the page shows in its place. */
    labels: Object.fromEntries([...named].flatMap(([ref, { label }]) => (label === undefined || !refs.has(ref) ? [] : [[ref, label]]))),
    /** Without `worker.list` no Account is listed, which does not say that there is none. */
    accountsUnknown: 'failed' in answers.workers || undefined,
    namesFailed: answers.names && 'failed' in answers.names ? answers.names.failed : undefined,
    unknown,
  }
}

export type View = ReturnType<typeof view>

/** A text that says only that nothing is asked, or says nothing. */
const NOTHING = /^\s*(?:(?:- )?(?:nothing|none)\.?|-)?\s*$/i

/** One thing asked of the operator: a `question`, or a `note` in another form. */
export interface Asked {
  project: string
  /** When the item says it was asked. */
  at?: string
  question?: string
  /** The numbered options after a question in prose, which the page shows with it. */
  options?: string
  recommend?: string
  /** `status` cut the recommendation, which is then in `rest` and not in `recommend`. */
  recommendCut?: true
  /** The first sentence of the note. */
  note?: string
  /** When the notes changed, for a note that says no time. */
  changedAt?: string
  /** What the page folds out. */
  rest?: string
  /** `status` left out what comes after this item. */
  cut?: true
}

/**
 * The items of the list of an asked text, each with the lines that belong to it; what stands before the first is left
 * out, save a question before numbered options. A text without a list is one item.
 */
function askedIn({ project, text, omitted, changedAt }: Result<'status'>['operator']['asked']['items'][number]): Asked[] {
  if (text === undefined) return []
  // A number of over three digits, such as a year at the start of a wrapped line, begins no item.
  const [before, ...parts] = text.split(/^([-*]|\d{1,3}[.)])(?:[ \t]+|$)/m)
  const listed = parts.filter((_, n) => n % 2)
  const items = listed.length ? listed : [before!]
  // A cut just after a marker leaves an item with nothing in it.
  const bare = omitted && listed.length > 0 && !unmarked(listed.at(-1)!).trim()
  const asked = optionsAsked(project, before!, parts, omitted, changedAt)
  const rows: Asked[] = asked ? [asked.row] : []
  for (const [n, raw] of items.entries()) {
    const last = n === items.length - 1
    if (n < (asked?.count ?? 0) || (bare && last)) continue
    const item = unmarked(raw).trim()
    const cut = omitted && last ? true : undefined
    if (!NOTHING.test(item) || cut) rows.push({ project, ...formOf(item, cut, changedAt), cut })
  }
  // What stands before the cut is whole. With nothing there, a "…" still says that there is more.
  if (bare) {
    if (rows.length) rows.at(-1)!.cut = true
    else rows.push({ project, ...formOf('', true, changedAt), cut: true })
  }
  return rows
}

/** A question in the prose directly before a list, with the numbered entries after it as its options. */
function optionsAsked(project: string, before: string, parts: string[], omitted: number | undefined, changedAt: string | undefined): { count: number; row: Asked } | undefined {
  const { at, text } = timed(unmarked(before).trim().split(/\n[ \t]*\n/).at(-1)!.trim())
  if (!text.endsWith('?')) return
  const options: string[] = []
  let count = 0
  // A numbered entry that says when it was asked is a question of its own.
  for (; /^\d/.test(parts[2 * count] ?? ''); count++) {
    const option = unmarked(parts[2 * count + 1]!).trim()
    if (timed(option).at !== undefined) break
    if (option) options.push(`${parts[2 * count]} ${option}`)
  }
  if (!count) return
  const cut = omitted && 2 * count === parts.length ? true : undefined
  // An empty last entry says that the cut is after the last option, not in it.
  if (cut && unmarked(parts.at(-1)!).trim()) options.push(ended(options.pop()!))
  return { count, row: { project, ...(at === undefined ? { changedAt } : { at }), question: oneLine(text), options: options.join('\n') || undefined, cut } }
}

/** The time a text says it was asked, and what follows it. */
function timed(item: string): { at?: string; text: string } {
  const [, day, time, after] = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC: ([\s\S]*)$/.exec(item) ?? []
  const date = new Date(`${day}T${time}:00.000Z`)
  // A day the calendar does not have, such as 30 February, is no time.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(`${day}T${time}`) ? { at: date.toISOString(), text: after! } : { text: item }
}

/**
 * Without the backticks, the `**`, the marks of headings and the boxes of Markdown; the `**` of a path such as `src/**`
 * stays. A heading begins a paragraph.
 */
const unmarked = (text: string) => text
  .replace(/`|(?<![/*])\*\*(?![/*])/g, '')
  .replace(/^[ \t]*#{1,6}[ \t]+/gm, '\n')
  .replace(/^([ \t]*(?:(?:[-*]|\d{1,3}[.)])[ \t]+)?)\[[ xX]\](?=\s|$)[ \t]*/gm, '$1')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** With the "…" that says the text goes on. */
const ended = (text: string) => (text.endsWith('…') ? text : /[.?!:]$/.test(text) ? `${text} …` : `${text}…`)

/** A dot after one of these ends no sentence: a number, an abbreviation, or "no." before a number. */
const ABBREVIATION = String.raw`(?<!\p{L})(?:e\.g|i\.e|vs|cf|approx|incl|fig|Mr|Mrs|Ms|Dr|[Nn]os?(?=\.\s*[\d#]))`
/**
 * Where a sentence ends before more text; else it ends with the paragraph. Before a small letter it ends none, so
 * "etc. and" goes on.
 */
const STOP = String.raw`(?:(?:[?!]|(?<!\d|${ABBREVIATION})\.)(?=\s(?!\s*\p{Ll})))`
/** Where a sentence ends a line, which a number may do. */
const LINE_END = new RegExp(String.raw`(?:[?!]|(?<!${ABBREVIATION})\.)["')\]]?(?=\n)`, 'u')
const MARKED = /^[ \t]+(?:[-*]|\d{1,3}[.)])[ \t]/
const NUMBERED = /^[ \t]+(\d{1,3})[.)][ \t]/
/** A line that begins with a small letter goes on with the sentence above. */
const GOES_ON = /^[ \t]*["'([]*\p{Ll}/u

/**
 * Where the detail of an item begins: at an empty line, or at an indented line that follows the end of a sentence or
 * begins a list. A line that begins with a small letter is none. Inside an unfinished sentence a number begins a list
 * only as 1 with a 2 after it, so a wrapped number is none. A question and its `Recommend:` that come later are no detail.
 */
function detailOf(text: string): number {
  const blank = text.search(/\n[ \t]*\n/)
  const lines = (blank < 0 ? text : text.slice(0, blank)).split('\n')
  const lastQuestion = lines.findLastIndex((line) => /\?(?:\s|$)/.test(line))
  const lastRecommend = lines.findLastIndex((line) => line.includes('Recommend:'))
  let asked = false
  let advised = false
  let length = 0
  for (const [n, line] of lines.entries()) {
    if (n && /^[ \t]/.test(line) && (advised || lastRecommend < n)) {
      const above = lines[n - 1]!.trimEnd()
      const over = LINE_END.test(`${above}\n${line.trim()}`)
      const stopped = over && !GOES_ON.test(line) && (asked || lastQuestion < n)
      const number = NUMBERED.exec(line)?.[1]
      const listBegins = number === undefined
        ? MARKED.test(line)
        : over || above.endsWith(':') || (number === '1' && lines.slice(n + 1).some((next) => NUMBERED.exec(next)?.[1] === '2'))
      if (stopped || listBegins) return length - 1
    }
    asked ||= /\?(?:\s|$)/.test(line)
    advised ||= line.includes('Recommend:')
    length += line.length + 1
  }
  return length - 1
}

/** `<date> <time> UTC: <question?> Recommend: <answer>.` as `docs/operations/coordinator-notes.md` gives it. */
function formOf(item: string, cut: true | undefined, changedAt: string | undefined): Omit<Asked, 'project' | 'cut'> {
  const { at, text } = timed(item)
  const end = detailOf(text)
  const detail = text.slice(end).trim()
  const note = () => {
    const { note, rest } = noteOf(text, end)
    // With detail after it, what stands unfolded is whole: the cut is in the detail.
    return cut ? { note: detail ? note : ended(note), rest: rest && ended(rest) } : { note, rest }
  }
  if (at === undefined) return { ...note(), changedAt }
  const line = oneLine(text.slice(0, end))
  if (cut && !detail) {
    // The last line of what `status` gave: no recommendation in it is known to be whole.
    const [, question, recommend] = /^(.+?\?) (Recommend:.*)$/.exec(line) ?? /^(.+\?) (R\S*)$/.exec(line) ?? []
    if (question !== undefined && ('Recommend:'.startsWith(recommend!) || recommend!.startsWith('Recommend:'))) return { at, question, recommendCut: true, rest: ended(recommend!) }
    return /\?(?: |$)/.test(line) ? { at, question: ended(line) } : { at, ...note() }
  }
  const [, question, recommend] = /^(.+?\?)(?: Recommend: (.+))?$/.exec(line) ?? []
  return question === undefined ? { at, ...note() } : { at, question, recommend, rest: detail ? (cut ? ended(detail) : detail) : undefined }
}

/** The most characters of a note that stand unfolded. */
const SHORT = 160

/** The first sentence of the first `head` characters of a text, within `SHORT` characters, and the rest of the text. */
function noteOf(text: string, head: number): { note: string; rest?: string } {
  const first = text.slice(0, head)
  const sentence = new RegExp(String.raw`^[\s\S]*?${STOP}`, 'u').exec(first)?.[0] ?? first
  let note = oneLine(sentence)
  let end = sentence.length
  if ([...note].length > SHORT) {
    note = ''
    end = 0
    // Whole words, with room for "…"; a word that alone is longer is cut.
    for (const { 0: word, index } of sentence.matchAll(/\S+/g)) {
      const more = note ? `${note} ${word}` : word
      if ([...more].length >= SHORT) {
        if (!note) {
          note = [...word].slice(0, SHORT - 1).join('')
          end = index + note.length
        }
        break
      }
      note = more
      end = index + word.length
    }
    note += '…'
  }
  return { note, rest: text.slice(end).trim() || undefined }
}

function problemsOf({ unconfirmed, notMounted, sandbox, settings }: Result<'status'>['host']): string[] {
  const names = ({ items, omitted }: { items: string[]; omitted: number }) => `${items.join(', ')}${omitted ? ` and ${omitted} more` : ''}`
  const earlier = unconfirmed.items.length + unconfirmed.omitted
  return [
    ...(earlier ? [`${earlier} ${earlier === 1 ? 'Attempt of an earlier Host is' : 'Attempts of an earlier Host are'} not confirmed stopped`] : []),
    ...(notMounted.items.length ? [`not mounted: ${names(notMounted)}`] : []),
    ...Object.entries(sandbox).flatMap(([row, state]) => (state === 'off' ? [`the sandbox of ${row} is off`] : state === 'unknown' ? [`whether the sandbox of ${row} is on is not known`] : [])),
    ...(settings.pendingRestart.items.length ? [`settings wait for a restart: ${names(settings.pendingRestart)}`] : []),
    ...(settings.reason === undefined ? [] : [`an edit of the settings was refused: ${settings.reason}`]),
  ]
}
