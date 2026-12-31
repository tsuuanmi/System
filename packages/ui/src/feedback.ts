/**
 * What the operator answers on Research: a new direction, its approval or pause, feedback, and what is to come of a result. Each
 * press is one file `<home>/projects/<project>/research/inbox/<id>.json`, and nothing else is written. A program outside the Host
 * looks there every 20 minutes, does what the file says and moves it to `inbox/taken/` or `inbox/refused/` with `taken` added. Until
 * then the page is given what is there as if it was done, so that a press shows at once and after a reload. A press that the
 * program refused is told for a week or until a later one about the same thing, without the reason of the file. While
 * `inbox/taken/` cannot be read none is told, but that is.
 */
import { randomBytes } from 'node:crypto'
import { closeSync, fchmodSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eachProject, isPlain, isText, isTime, readLearning, tried, type Learning } from './learning.ts'
import { below, isMap, MOST_LISTED } from './questions.ts'
import { codeOf, read, Refused, refused } from './schedules.ts'

/** The most files that wait in one `inbox/`. */
const MOST_WAITING = 50
/** As many characters as the program keeps of a text. */
const MOST_TEXT = 1000
/** How much of a title, or of a state in words, a file holds. */
const MOST_SHOWN = 300
const WEEK_MS = 7 * 24 * 60 * 60_000

/** The answers that each kind of result takes, with the word on the button. */
const DEVELOPMENT = { approved: 'Approve', later: 'Later', dropped: 'Drop' }
const ANSWERS: Record<string, Record<string, string>> = { insight: { used: 'Use', dropped: 'Drop' }, development: DEVELOPMENT, operations: DEVELOPMENT }

/** The buttons of a direction in each state. */
const DIRECTION: Record<string, { approve?: string; pause?: string }> = {
  proposed: { approve: 'Approve', pause: 'Not now' },
  approved: { pause: 'Pause' },
  paused: { approve: 'Approve' },
}

type Act =
  | { kind: 'direction'; goal: string }
  | { kind: 'approve' | 'pause'; direction: string }
  | { kind: 'feedback'; direction: string; text: string }
  | { kind: 'feedback'; topic: string; text: string }
  | { kind: 'answer'; outcome: string; topic: string; said: string }
/** `words` is what stood on the button. */
type Press = Act & { id: string; at: string; words?: string }
interface Shown {
  title: string
  words: string
  state: string
}

/** The presses as the page is given them beside the learning, in which the others stand as done. */
export interface Feedback {
  /** The Projects with a folder `research/`, which alone take a press. */
  projects: string[]
  /** The new directions that wait. */
  starting: { project: string; id: string; at: string; goal: string }[]
  /** The feedback on Topics that waits. */
  said: { project: string; topic: string; at: string; text: string }[]
  refused: ({ project: string } & Press)[]
}

/** The press that a file holds: its fields that are known here. */
function pressOf(value: unknown): { press: Press; taken?: string } {
  const none = refused('is no press of the page')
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

const byTime = (a: Press, b: Press) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1)

export function createFeedback(home: string, { now = Date.now }: { now?: () => number } = {}) {
  /** The presses of a directory, the oldest first. With `since` only files that were changed after it, the newest of them where they are many. */
  function pressesIn(left: Learning['refused'], project: string, directory: string | undefined, part: string, since?: number) {
    const found: ReturnType<typeof pressOf>[] = []
    if (directory === undefined) return found
    let files = readdirSync(directory).filter((name) => name.endsWith('.json'))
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
        const path = join(directory, file)
        const stat = lstatSync(path, { throwIfNoEntry: false })
        // Taken since it was listed.
        if (!stat) return
        if (!stat.isFile()) throw refused('is a link or no file')
        const bytes = read(path, '')?.bytes
        if (!bytes) return
        let value: unknown
        try {
          value = JSON.parse(bytes.toString())
        } catch {}
        found.push(pressOf(value))
      })
    return found.sort((a, b) => byTime(a.press, b.press))
  }

  /** Puts a press that waits into what the files say. */
  function apply(project: string, press: Press, { research }: Learning, feedback: Feedback): void {
    if (press.kind === 'direction') return void feedback.starting.push({ project, id: press.id, at: press.at, goal: press.goal })
    if (press.kind === 'answer') {
      const result = research.results.find((one) => one.project === project && one.topic === press.topic && one.id === press.outcome)
      if (result && result.state !== 'done') result.state = press.said
      return
    }
    if ('topic' in press) return void feedback.said.push({ project, topic: press.topic, at: press.at, text: press.text })
    const direction = research.directions.find((one) => one.project === project && one.direction === press.direction)
    if (!direction) return
    if (press.kind === 'feedback') direction.feedback.push({ at: press.at, text: press.text })
    else if (press.kind === 'approve') Object.assign(direction, { state: 'approved', approved: press.at })
    else direction.state = 'paused'
  }

  /** What the files of the Host home say, with the presses that wait as if they were done. */
  function shown(): { learning: Learning; feedback: Feedback } {
    const learning = readLearning(home)
    const feedback: Feedback = { projects: [], starting: [], said: [], refused: [] }
    const left = learning.research.refused
    // What cannot be read above `inbox` is told with the directions.
    eachProject(home, [], (project, directory) =>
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
    )
    return { learning, feedback }
  }

  /** Writes a press as a file that appears whole under its name, and never in the place of another. */
  function keep(project: string, act: Act, shown: Shown): void {
    let path = realpathSync(home)
    for (const part of ['projects', project, 'research']) {
      const next = below(path, part)
      if (next === undefined) throw refused(`the folder ${part} is gone`)
      path = next
    }
    if (below(path, 'inbox') === undefined) mkdirSync(join(path, 'inbox'), { mode: 0o700 })
    const inbox = below(path, 'inbox')!
    if (readdirSync(inbox).filter((name) => name.endsWith('.json')).length >= MOST_WAITING)
      throw refused(`${MOST_WAITING} presses of this Project wait to be taken. Press again once they were taken, within 20 minutes as a rule.`)
    const id = `p-${randomBytes(8).toString('hex')}`
    const next = join(inbox, `.${id}.tmp`)
    try {
      const file = openSync(next, 'wx', 0o600)
      try {
        // The umask may have taken from the mode of `open`.
        fchmodSync(file, 0o600)
        writeFileSync(file, `${JSON.stringify({ id, at: new Date(now()).toISOString(), by: 'dashboard', ...act, shown }, null, 2)}\n`)
        fsyncSync(file)
      } finally {
        closeSync(file)
      }
      // Unlike a rename, a link never takes the place of a file.
      linkSync(next, join(inbox, `${id}.json`))
    } finally {
      rmSync(next, { force: true })
    }
  }

  /** The press that a request asks for and what stood there, or the status and the reason of its refusal. `named` gives the Topics that no file names. */
  async function asked(
    body: Record<string, unknown>,
    named: () => Promise<Set<string>>,
  ): Promise<{ project: string; act: Act; seen: Shown } | [number, string]> {
    const { project, kind, direction, topic, outcome, said } = body
    const { learning, feedback } = shown()
    const { research } = learning
    const gone: [number, string] = [422, 'That is not on the page any more. Read the page again.']
    if (typeof project !== 'string' || !feedback.projects.includes(project)) return gone
    /** The words of the button where the page showed this very thing in this state, cut as the page cuts them. */
    const stood = (words: string[], thing?: { title: string; state: string }): Shown | undefined => {
      const { title, state, words: pressed } = isMap(body.shown) ? body.shown : {}
      if (!isText(title) || typeof state !== 'string' || !words.includes(pressed as string)) return undefined
      const seen = { title: title.slice(0, MOST_SHOWN), words: pressed as string, state: state.slice(0, MOST_SHOWN) }
      return !thing || (seen.title === thing.title.slice(0, MOST_SHOWN) && seen.state === thing.state) ? seen : undefined
    }
    const changed: [number, string] = [409, 'This changed since the page was read. Look at it again, then press again.']
    const textOf = (value: unknown): { text: string } | [number, string] => {
      const text = typeof value === 'string' ? value.trim() : ''
      if (!text) return [422, 'There is no text yet. Write it, then press again.']
      if (text.length > MOST_TEXT) return [422, TOO_LONG]
      return { text }
    }
    if (kind === 'direction') {
      const goal = textOf(body.goal)
      return Array.isArray(goal) ? goal : { project, act: { kind, goal: goal.text }, seen: { title: 'New direction', words: 'Start', state: '' } }
    }
    if (kind === 'answer') {
      const result = research.results.find((one) => one.project === project && one.topic === topic && one.id !== undefined && one.id === outcome)
      if (!result) return gone
      const words = ANSWERS[result.kind] ?? {}
      if (typeof said !== 'string' || !Object.hasOwn(words, said) || ['done', 'unknown'].includes(result.state))
        return [422, 'This result takes no such answer. Read the page again.']
      const seen = stood([words[said]!], { title: result.what, state: result.state })
      return seen ? { project, act: { kind, outcome: result.id!, topic: result.topic, said }, seen } : changed
    }
    if (kind !== 'approve' && kind !== 'pause' && kind !== 'feedback') return [422, 'The page does not know this press. Read the page again.']
    if (kind === 'feedback' && topic !== undefined) {
      if (!isPlain(topic) || direction !== undefined) return gone
      const key = `${project}/${topic}`
      const ofFiles = [...learning.topics, ...research.outlines, ...research.results].some((one) => one.project === project && one.topic === topic)
      if (!ofFiles && !research.directions.some((one) => one.topics.includes(key)) && !(await named()).has(key)) return gone
      const text = textOf(body.text)
      if (Array.isArray(text)) return text
      const seen = stood(['Send'])
      return seen ? { project, act: { kind, topic, ...text }, seen } : changed
    }
    const found = research.directions.find((one) => one.project === project && one.direction === direction)
    if (!found) return gone
    const thing = { title: found.title, state: found.state }
    if (kind === 'feedback') {
      const text = textOf(body.text)
      if (Array.isArray(text)) return text
      const seen = stood(['Send'], thing)
      return seen ? { project, act: { kind, direction: found.direction, ...text }, seen } : changed
    }
    const words = Object.hasOwn(DIRECTION, found.state) ? DIRECTION[found.state]![kind] : undefined
    const seen = words === undefined ? undefined : stood([words], thing)
    return seen ? { project, act: { kind, direction: found.direction }, seen } : changed
  }

  return {
    shown,
    /** Keeps a press. The answer is what the page then shows, or why nothing was written. */
    async press(body: Record<string, unknown>, named: () => Promise<Set<string>>): Promise<[number, { refused: string } | ReturnType<typeof shown>]> {
      const found = await asked(body, named)
      if (Array.isArray(found)) return [found[0], { refused: found[1] }]
      try {
        keep(found.project, found.act, found.seen)
      } catch (error) {
        if (!(error instanceof Refused))
          return [409, { refused: `Nothing was kept: the folder inbox could not be written (${codeOf(error)}). Mend that, then press again.` }]
        const why = error.message
        return [409, { refused: why.startsWith('the ') ? `Nothing was kept: ${why}. Make it a folder, then press again.` : why }]
      }
      return [200, shown()]
    },
  }
}
export type FeedbackPresses = ReturnType<typeof createFeedback>
/** Also what is said of a request that is longer than any press. */
export const TOO_LONG = `That is longer than ${MOST_TEXT.toLocaleString('en')} characters. Shorten it, then press again.`
