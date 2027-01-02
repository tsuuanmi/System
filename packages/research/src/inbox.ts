/**
 * What the operator says on research: a new direction, its approval or pause, feedback, and what is to come of a result. The one
 * writer of it, for the dashboard and for the operation `research.say`. Each word is one file
 * `<home>/projects/<project>/research/inbox/<id>.json`, called a press, and nothing else is kept. The next look of the Host at a Project
 * that is given to it (`words.ts`), and for another one a program outside the Host, does what the file says and moves it to
 * `inbox/taken/` or `inbox/refused/` with `taken` added. Until then what is read is given as if it was done, so that a press shows at
 * once and after a reload, and the rounds (`rounds.ts`) follow it. A press that was refused is told for a week or until a later one about
 * the same thing, without the reason of the file. While `inbox/taken/` cannot be read none is told, but that is.
 * Which directions hold for what the operator did not answer yet is counted here too, with the answers that wait (`holdOf`).
 */
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, fchmodSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { below, codeOf, isMap, MOST_LISTED, read, Refused, refused, whyOf } from './files.ts'
import { answeredAt, eachProject, isBuilt, isPlain, isText, isTime, mapOf, readLearning, textOf, tried, type Learning } from './learning.ts'

/** The most files that wait in one `inbox/`. */
export const MOST_WAITING = 50
/** As many characters as are kept of a text. */
export const MOST_TEXT = 1000
/** How much of a title, or of a state in words, a file holds. */
export const MOST_SHOWN = 300
const DAY_MS = 24 * 60 * 60_000
const WEEK_MS = 7 * DAY_MS

/** The answers that each kind of result takes, with the word on the button. */
const DEVELOPMENT = { approved: 'Approve', later: 'Later', dropped: 'Drop' }
const ANSWERS: Record<string, Record<string, string>> = { insight: { used: 'Use', dropped: 'Drop' }, development: DEVELOPMENT, operations: DEVELOPMENT }
/** Those of a result that was built: whether it was of use. */
const USE = { used: 'Used', unused: 'Not used' }
/** The answers of a result in its state: none of an insight that is done, and none where its kind is not known. */
const answersOf = ({ kind, state }: { kind: string; state: string }): Record<string, string> => {
  if (isBuilt(kind) && ['done', ...Object.keys(USE)].includes(state)) return USE
  return state === 'done' || !Object.hasOwn(ANSWERS, kind) ? {} : ANSWERS[kind]!
}

/** The buttons of a direction in each state. */
const DIRECTION: Record<string, { approve?: string; pause?: string }> = {
  proposed: { approve: 'Approve', pause: 'Not now' },
  approved: { pause: 'Pause' },
  paused: { approve: 'Approve' },
}
/** What a direction in this state takes, with the word for each. */
export const directionTakes = (state: string) => (Object.hasOwn(DIRECTION, state) ? DIRECTION[state]! : {})
/** What a result takes, with the word for each: nothing where no press can name it, where an insight is done and where its kind or state is not known. */
export const resultTakes = (result: { id?: string; kind: string; state: string }): Record<string, string> =>
  result.id === undefined || result.state === 'unknown' ? {} : answersOf(result)

type Act =
  | { kind: 'direction'; goal: string }
  | { kind: 'approve' | 'pause'; direction: string }
  | { kind: 'feedback'; direction: string; text: string }
  | { kind: 'feedback'; topic: string; text: string }
  | { kind: 'answer'; outcome: string; topic: string; said: string }
/** `words` is what stood on the button. */
export type Press = Act & { id: string; at: string; words?: string }
/** What stood there when it was said. */
export interface Shown {
  title: string
  words: string
  state: string
}
/** What the operator is told of a direction or a result: a direction has a goal, a result may have a reason and a level. */
export interface Thing {
  title: string
  state: string
  goal?: string
  why?: string
  level?: string
}
/**
 * What stood there for the one who says it, or nothing where that was not this. `words` is the word for it, `thing` what stands
 * there now; `held`: whether it must be the same still.
 */
export type Stood = (words: string, thing: Thing, held: boolean) => Shown | undefined
/** Why nothing was kept: what is wrong, and of a fault of the files what that is, in no word of a file. */
export type Refusal =
  | { why: 'project' | 'direction' | 'topic' | 'result' | 'answer' | 'kind' | 'takes' | 'changed' | 'empty' | 'long' | 'full' }
  | { why: 'folder' | 'write'; fault: string }

/** A result as what is told of it. */
export const thingOf = ({ what, state, why, level }: Learning['research']['results'][number]): Thing => ({
  title: what,
  state,
  ...(why === undefined ? {} : { why }),
  ...(level === undefined ? {} : { level }),
})
/** Tells a thing as it stands from the same one after a field of `Thing` changed, also past the length at which a session is given a text. */
export const seenOf = ({ title, state, goal, why, level }: Thing) =>
  createHash('sha256')
    .update(JSON.stringify([title, state, goal, why, level]))
    .digest('hex')
    .slice(0, 12)

/** The presses as they are given beside the learning, in which the others stand as done. */
export interface Feedback {
  /** The Projects with a folder `research/`, which alone take a press. */
  projects: string[]
  /** The new directions that wait. */
  starting: { project: string; id: string; at: string; goal: string }[]
  /** The feedback on Topics that waits. */
  said: { project: string; topic: string; at: string; text: string }[]
  refused: ({ project: string } & Press)[]
}

/** Of a file that holds no press: `value` is what it holds, and nothing where that is not known. */
export class NoPress extends Refused {
  readonly value: unknown
  constructor(value: unknown) {
    super('is no press of the page')
    this.value = value
  }
}
/** The press that a file holds: its fields that are known here. */
export function pressOf(value: unknown): { press: Press; taken?: string } {
  const none = new NoPress(value)
  if (!isMap(value)) throw none
  const { id, at, kind, taken, shown } = value
  const text = (key: string) => {
    const one = value[key]
    if (!isText(one)) throw none
    return one
  }
  if (typeof id !== 'string' || !/^p-[0-9a-f]{16}$/.test(id) || !isTime(at)) throw none
  const act = (): Act => {
    if (kind === 'direction') return { kind, goal: text('goal') }
    if (kind === 'approve' || kind === 'pause') return { kind, direction: text('direction') }
    if (kind === 'feedback')
      return value.topic === undefined ? { kind, direction: text('direction'), text: text('text') } : { kind, topic: text('topic'), text: text('text') }
    if (kind === 'answer') return { kind, outcome: text('outcome'), topic: text('topic'), said: text('said') }
    throw none
  }
  const words = isMap(shown) && isText(shown.words) ? { words: shown.words.slice(0, MOST_SHOWN) } : {}
  return { press: { id, at, ...act(), ...words }, ...(isMap(taken) && isTime(taken.at) ? { taken: taken.at } : {}) }
}

/** The names of the files of a directory that can hold a press. */
export const pressFiles = (directory: string) => readdirSync(directory).filter((name) => name.endsWith('.json'))
/** The press of a file with all that the file holds, or nothing where it is gone. */
export function readPress(path: string): (ReturnType<typeof pressOf> & { value: Record<string, unknown> }) | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  // Taken since it was listed.
  if (!stat) return undefined
  if (!stat.isFile()) throw refused('is a link or no file')
  const bytes = read(path, '')?.bytes
  if (!bytes) return undefined
  let value: unknown
  try {
    value = JSON.parse(bytes.toString())
  } catch {}
  return { ...pressOf(value), value: value as Record<string, unknown> }
}

/** The state of a direction once the press on it is carried out. */
export const STATE = { approve: 'approved', pause: 'paused' }

/** What a press is about, by which a later one is told from one about another thing: what is said of a direction is not its state. */
const aboutOf = (press: Press) =>
  press.kind === 'direction'
    ? 'a new direction'
    : press.kind === 'answer'
      ? `result ${press.topic}/${press.outcome}`
      : press.kind === 'feedback'
        ? 'topic' in press
          ? `feedback on topic ${press.topic}`
          : `feedback on direction ${press.direction}`
        : `direction ${press.direction}`

/** The order in which the words were said: of two at one time the name of the file decides. */
export const byTime = (a: { at: string; file: string }, b: { at: string; file: string }) => Date.parse(a.at) - Date.parse(b.at) || (a.file < b.file ? -1 : 1)

/** `by` is the way the words came: each file says it. */
export function createInbox(home: string, by: 'dashboard' | 'session', { now = Date.now }: { now?: () => number } = {}) {
  /** The presses of a directory, the oldest first. With `since` only files that were changed after it, the newest of them where they are many. */
  function pressesIn(left: Learning['refused'], project: string, directory: string | undefined, part: string, since?: number) {
    const found: (ReturnType<typeof pressOf> & { at: string; file: string })[] = []
    if (directory === undefined) return found
    let files = pressFiles(directory)
    if (since !== undefined)
      files = files
        .flatMap((file) => {
          const changed = lstatSync(join(directory, file), { throwIfNoEntry: false })?.mtimeMs ?? 0
          return changed >= since ? [{ file, changed }] : []
        })
        .sort((a, b) => b.changed - a.changed)
        .map(({ file }) => file)
    for (const file of files.slice(0, MOST_LISTED).sort())
      tried(left, project, `${part}/${file}`, () => {
        const one = readPress(join(directory, file))
        if (one) found.push({ ...one, at: one.press.at, file })
      })
    return found.sort(byTime)
  }

  /** Puts a press that waits into what the files say. */
  function apply(project: string, press: Press, { research }: Learning, feedback: Feedback): void {
    if (press.kind === 'direction') return void feedback.starting.push({ project, id: press.id, at: press.at, goal: press.goal })
    if (press.kind === 'answer') {
      const result = research.results.find((one) => one.project === project && one.topic === press.topic && one.id === press.outcome)
      if (!result) return
      // One that was built meanwhile takes only a word on its use: an approval from before is none.
      if (!Object.hasOwn(resultTakes(result), press.said)) return
      result.state = press.said
      delete result.unused
      delete result.unusedFrom
      answeredAt.set(result, press.at)
      return
    }
    if ('topic' in press) return void feedback.said.push({ project, topic: press.topic, at: press.at, text: press.text })
    const direction = research.directions.find((one) => one.project === project && one.direction === press.direction)
    if (!direction) return
    if (press.kind === 'feedback') direction.feedback.push({ at: press.at, text: press.text })
    else Object.assign(direction, { state: STATE[press.kind] }, press.kind === 'approve' ? { approved: press.at } : {})
  }

  /** The state that the presses which wait give a direction, or nothing where none does. Throws where one cannot be read: it may be a pause. */
  function waitingState(project: string, research: string, direction: string): string | undefined {
    const left: Learning['refused'] = []
    let state: string | undefined
    for (const { press } of pressesIn(left, project, below(research, 'inbox'), 'research/inbox'))
      if ((press.kind === 'approve' || press.kind === 'pause') && press.direction === direction) state = STATE[press.kind]
    if (left[0]) throw refused(left[0].why)
    return state
  }

  /** What the files of the Host home say, or those of the Project `only`, with the presses that wait as if they were done. */
  function shown(only?: string): { learning: Learning; feedback: Feedback } {
    const learning = readLearning(home, only, now())
    const feedback: Feedback = { projects: [], starting: [], said: [], refused: [] }
    const left = learning.research.refused
    // What cannot be read above `inbox` is told with the directions.
    eachProject(
      home,
      [],
      (project, directory) =>
        tried([], project, 'research', () => {
          const research = below(directory, 'research')
          if (research === undefined) return
          feedback.projects.push(project)
          tried(left, project, 'research/inbox', () => {
            const inbox = below(research, 'inbox')
            if (inbox === undefined) return
            const since = now() - WEEK_MS
            const waiting = pressesIn(left, project, inbox, 'research/inbox')
            for (const { press } of waiting) apply(project, press, learning, feedback)
            // Where one of these cannot be read, that is told, and what waits stands all the same.
            const within = (part: string) => {
              let found: ReturnType<typeof pressesIn> | undefined
              const path = `research/inbox/${part}`
              tried(left, project, path, () => void (found = pressesIn(left, project, below(inbox, part), path, since)))
              return found
            }
            const no = within('refused')
            if (!no?.length) return
            const did = within('taken')
            // Not known: which of the refusals a later press ended.
            if (!did) return
            const all = [...waiting, ...did, ...no]
            for (const { press, taken } of no) {
              if (taken === undefined || Date.parse(taken) < since) continue
              const about = aboutOf(press)
              // Of two new directions that wait together neither is about the other: only one that was made after the refusal takes its text away.
              const from = Date.parse(press.kind === 'direction' ? taken : press.at)
              if (!all.some((one) => one.press !== press && aboutOf(one.press) === about && Date.parse(one.press.at) > from))
                feedback.refused.push({ project, ...press })
            }
          })
        }),
      only,
    )
    return { learning, feedback }
  }

  /**
   * Removes what a writer that was ended halfway left of its temporary file, with the operator's words in it. That
   * of a session is ended after 20 seconds and no writer waits for anything, so a file that is a day old is taken for left over. Of
   * very many some go with each press. A fault here holds no press back.
   */
  function clear(inbox: string, names: string[]): void {
    for (const name of names.filter((one) => /^\.p-[0-9a-f]{16}\.tmp$/.test(one)).slice(0, MOST_LISTED))
      try {
        const path = join(inbox, name)
        const stat = lstatSync(path)
        if (stat.isFile() && now() - stat.mtimeMs > DAY_MS) rmSync(path)
      } catch {}
  }

  /** Writes a press as a file that appears whole under its name, and never in the place of another. */
  function keep(project: string, act: Act, shown: Shown): { id: string } | Refusal {
    try {
      let path = realpathSync(home)
      for (const part of ['projects', project, 'research']) {
        const next = below(path, part)
        if (next === undefined) throw refused(`the folder ${part} is gone`)
        path = next
      }
      if (below(path, 'inbox') === undefined) mkdirSync(join(path, 'inbox'), { mode: 0o700 })
      const inbox = below(path, 'inbox')!
      const names = readdirSync(inbox)
      clear(inbox, names)
      if (names.filter((name) => name.endsWith('.json')).length >= MOST_WAITING) return { why: 'full' }
      const id = `p-${randomBytes(8).toString('hex')}`
      const next = join(inbox, `.${id}.tmp`)
      try {
        const file = openSync(next, 'wx', 0o600)
        try {
          // The umask may have taken from the mode of `open`.
          fchmodSync(file, 0o600)
          writeFileSync(file, `${JSON.stringify({ id, at: new Date(now()).toISOString(), by, ...act, shown }, null, 2)}\n`)
          fsyncSync(file)
        } finally {
          closeSync(file)
        }
        // Unlike a rename, a link never takes the place of a file.
        linkSync(next, join(inbox, `${id}.json`))
      } finally {
        rmSync(next, { force: true })
      }
      return { id }
    } catch (error) {
      return error instanceof Refused ? { why: 'folder', fault: error.message } : { why: 'write', fault: codeOf(error) }
    }
  }

  /** The press that is asked for and what stood there, or why there is none. `named` gives the Topics that no file names. */
  async function asked(
    body: Record<string, unknown>,
    named: () => Promise<Set<string>>,
    stood: Stood,
  ): Promise<{ project: string; act: Act; seen: Shown } | Refusal> {
    const { project, kind, direction, topic, outcome, said } = body
    const { learning, feedback } = shown()
    const { research } = learning
    if (typeof project !== 'string' || !feedback.projects.includes(project)) return { why: 'project' }
    const textOf = (value: unknown): { text: string } | Refusal => {
      const text = typeof value === 'string' ? value.trim() : ''
      return !text ? { why: 'empty' } : text.length > MOST_TEXT ? { why: 'long' } : { text }
    }
    const made = (act: Act, seen: Shown | undefined) => (seen ? { project, act, seen } : ({ why: 'changed' } as const))
    if (kind === 'direction') {
      const goal = textOf(body.goal)
      return 'why' in goal ? goal : made({ kind, goal: goal.text }, { title: 'New direction', words: 'Start', state: '' })
    }
    if (kind === 'answer') {
      const result = research.results.find((one) => one.project === project && one.topic === topic && one.id !== undefined && one.id === outcome)
      if (!result) return { why: 'result' }
      const words = resultTakes(result)
      if (typeof said !== 'string' || !Object.hasOwn(words, said)) return { why: 'answer' }
      return made({ kind, outcome: result.id!, topic: result.topic, said }, stood(words[said]!, thingOf(result), true))
    }
    if (kind !== 'approve' && kind !== 'pause' && kind !== 'feedback') return { why: 'kind' }
    if (kind === 'feedback' && topic !== undefined) {
      if (!isPlain(topic) || direction !== undefined) return { why: 'topic' }
      const key = `${project}/${topic}`
      const ofFiles = [...research.outlines, ...learning.topics, ...research.results].filter((one) => one.project === project && one.topic === topic)
      if (!ofFiles.length && !research.directions.some((one) => one.topics.includes(key)) && !(await named()).has(key)) return { why: 'topic' }
      const text = textOf(body.text)
      if ('why' in text) return text
      const titled = ofFiles.find((one) => 'title' in one)
      return made({ kind, topic, ...text }, stood('Send', { title: titled && 'title' in titled ? titled.title : topic, state: '' }, false))
    }
    const found = research.directions.find((one) => one.project === project && one.direction === direction)
    if (!found) return { why: 'direction' }
    if (kind === 'feedback') {
      const text = textOf(body.text)
      return 'why' in text ? text : made({ kind, direction: found.direction, ...text }, stood('Send', found, true))
    }
    const words = directionTakes(found.state)[kind]
    return words === undefined ? { why: 'takes' } : made({ kind, direction: found.direction }, stood(words, found, true))
  }

  return {
    shown,
    waitingState,
    /** Keeps what was said as one file, whose ID is the answer, or says why nothing was written. */
    async press(body: Record<string, unknown>, named: () => Promise<Set<string>>, stood: Stood): Promise<{ id: string } | Refusal> {
      const found = await asked(body, named, stood)
      return 'why' in found ? found : keep(found.project, found.act, found.seen)
    },
  }
}
export type Inbox = ReturnType<typeof createInbox>

/**
 * Why a direction holds, or nothing while fewer than `holdAt` of its results wait for the operator: the one count, for the rounds, the
 * Schedules and the page. `topic` counts as one of the direction also where its outline is not among those that were read. Where the results cannot
 * be read it holds, and has no `came`.
 */
export function holdOf({ outlines, results, refused: left }: Learning['research'], direction: string, topic: string, holdAt: number) {
  const unread = left.find((one) => one.file === 'research/outcomes.yml')?.why
  if (unread !== undefined) return { why: `research/outcomes.yml cannot be used: ${unread}` }
  const under = outlines.filter((one) => one.direction === direction)
  const topics = new Set([topic, ...under.map((one) => one.topic)])
  const came = results.filter((one) => topics.has(one.topic))
  const wait = came.filter(({ kind, state }) => state === 'proposed' && isBuilt(kind)).length
  if (wait < holdAt) return undefined
  return { why: `${wait} ${wait === 1 ? 'result of its direction waits' : 'results of its direction wait'} for the operator's answer`, under, topics, came }
}

/** The direction that the outline of each of these Topics names, or why that is not known; nothing of one without an outline or a direction. */
function directionsOf(home: string, project: string, topics: string[]): { topic: string; direction?: string; why?: string }[] {
  return topics.flatMap((topic): ReturnType<typeof directionsOf> => {
    try {
      const research = below(join(home, 'projects', project), 'research')
      const outlines = research === undefined ? undefined : below(research, 'topics')
      const direction = textOf(outlines === undefined ? undefined : mapOf(join(outlines, `${topic}.yml`))?.direction, 'direction')
      return direction === undefined ? [] : [{ topic, direction }]
    } catch (error) {
      return [{ topic, why: `its outline cannot be used: ${whyOf(error)}` }]
    }
  })
}
/** Those of these Topics that can be held: their outline names a direction, or cannot be read. */
export const directedTopics = (home: string, project: string, topics: string[]) => directionsOf(home, project, topics).map(({ topic }) => topic)

/** Those of these Topics whose direction holds, each with why. One without an outline, or whose outline names no direction, never does, and none with a `holdAt` of 0. */
export function heldTopics(home: string, project: string, topics: string[], holdAt: number): { topic: string; why: string }[] {
  if (!holdAt) return []
  let said: Learning['research'] | undefined
  return directionsOf(home, project, topics).flatMap(({ topic, direction, why }) => {
    if (direction === undefined) return [{ topic, why: why! }]
    const hold = holdOf((said ??= createInbox(home, 'session').shown(project).learning.research), direction, topic, holdAt)
    return hold ? [{ topic, why: hold.why }] : []
  })
}
