/**
 * What the operator presses on research, as the page gives and is told it. The reader and the writer of the files are those of
 * `@system/research/inbox`; here is only what stood on the page, and the words and the status of each refusal.
 */
import { isMap } from '@system/research/files'
import { createInbox, MOST_SHOWN, MOST_TEXT, MOST_WAITING, type Inbox, type Refusal, type Stood } from '@system/research/inbox'
import { isText } from '@system/research/learning'

/** Also what is said of a request that is longer than any press. */
export const TOO_LONG = `That is longer than ${MOST_TEXT.toLocaleString('en')} characters. Shorten it, then press again.`
const GONE: [number, string] = [422, 'That is not on the page any more. Read the page again.']
const CHANGED: [number, string] = [409, 'This changed since the page was read. Look at it again, then press again.']
const REFUSED: Record<Exclude<Refusal['why'], 'folder' | 'write'>, [number, string]> = {
  project: GONE,
  direction: GONE,
  topic: GONE,
  result: GONE,
  answer: [422, 'This result takes no such answer. Read the page again.'],
  kind: [422, 'The page does not know this press. Read the page again.'],
  takes: CHANGED,
  changed: CHANGED,
  empty: [422, 'There is no text yet. Write it, then press again.'],
  long: [422, TOO_LONG],
  full: [409, `${MOST_WAITING} presses of this Project wait to be taken. Press again once they were taken, within 20 minutes as a rule.`],
}
function told(refusal: Refusal): [number, string] {
  if (refusal.why === 'folder') return [409, `Nothing was kept: ${refusal.fault}. Make it a folder, then press again.`]
  if (refusal.why === 'write') return [409, `Nothing was kept: the folder inbox could not be written (${refusal.fault}). Mend that, then press again.`]
  return REFUSED[refusal.why]
}

/** What the request says stood on the page, where the page showed this very thing in this state, cut as the page cuts them. */
const stoodIn =
  (shown: unknown): Stood =>
  (words, thing, held) => {
    const { title, state, words: pressed } = isMap(shown) ? shown : {}
    if (!isText(title) || typeof state !== 'string' || pressed !== words) return undefined
    const seen = { title: title.slice(0, MOST_SHOWN), words, state: state.slice(0, MOST_SHOWN) }
    return !held || (seen.title === thing.title.slice(0, MOST_SHOWN) && seen.state === thing.state) ? seen : undefined
  }

export function createFeedback(home: string, io: { now?: () => number } = {}) {
  const inbox = createInbox(home, 'dashboard', io)
  const shown = () => inbox.shown()
  /** How many presses were answered: of two answers the one with the higher number holds what the other does. */
  let order = 0
  return {
    shown,
    /** Keeps a press. The answer is what the page then shows, or why nothing was written. */
    async press(
      body: Record<string, unknown>,
      named: () => Promise<Set<string>>,
    ): Promise<[number, { refused: string } | (ReturnType<Inbox['shown']> & { order: number })]> {
      const kept = await inbox.press(body, named, stoodIn(body.shown))
      if ('id' in kept) return [200, { ...shown(), order: ++order }]
      const [status, why] = told(kept)
      return [status, { refused: why }]
    },
  }
}
export type FeedbackPresses = ReturnType<typeof createFeedback>
