/**
 * The dashboard's side of the Changelog: it starts `bin/changelog.ts`, which reads GitHub, and keeps the last good answer in
 * memory. Nobody waits for a read: each ask is answered at once with what is known.
 */
import { answerOf, run, type Setup, type Watch } from './approve-button.ts'
import type { Part, Release, Told } from './changelog.ts'

/** The repository of a Changelog by its name, `owner/name`, as the command, `--changelog` and the row take it. */
export const CHANGELOG_REPOSITORY = /^[A-Za-z\d][A-Za-z\d-]*\/(?!\.{1,2}$)[\w.-]+$/

/** A read that nobody asked for by itself begins this long after the one before began. */
const REGULAR_MS = 5 * 60_000
/** Only a command that does not keep its own limit, which is shorter, reaches this one. */
const READ_MS = 3 * 60_000

type Good = Told & { at: string }
/** What the page is told: the last good answer with the time its read began, why the last read failed, and whether one runs. */
export interface Shown extends Partial<Good> {
  repository: string
  failed?: string
  reading?: true
}

type Fields = Record<string, unknown>
const isText = (value: unknown): value is string => typeof value === 'string'
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isTime = (value: unknown): value is string => isText(value) && /^\d{4}-\d\d-\d\dT/.test(value) && !Number.isNaN(Date.parse(value))
const isPull = (one: Fields) => isCount(one.number) && isText(one.url) && one.url.startsWith('https://github.com/')
const isPart = (one: Fields) =>
  (one.lines as Fields[]).every((line) => isPull(line) && isText(line.sentence) && isTime(line.time)) &&
  (one.inside as Fields[]).every((pull) => isPull(pull) && isText(pull.title))

/** The answer, when it is whole; one of another form can throw. */
function toldIn({ next, releases, older, unread }: Fields): Told | undefined {
  const fits =
    isPart(next as Fields) &&
    (releases as Fields[]).every((one) => isCount(one.number) && isText(one.commit) && /^[0-9a-f]{40}$/.test(one.commit) && isTime(one.time) && isPart(one)) &&
    isCount(older) &&
    isCount(unread)
  return fits ? { next: next as Part, releases: releases as Release[], older, unread } : undefined
}

export function changelogs(setup: Setup, { now = Date.now, watch = (() => {}) as Watch } = {}) {
  let good: Good | undefined
  let failed: string | undefined
  let began: number | undefined
  let reading: ReturnType<typeof run> | undefined
  let stopped = false

  const begin = () => {
    const at = (began = now())
    const one = (reading = run(setup, '', READ_MS, watch))
    void one.ran.then((ran) => {
      reading = undefined
      // What it wrote as an error can hold a path or a login, and what the system says of one that did not start a path.
      const found = ran.unstarted === undefined ? answerOf({ ...ran, err: '' }) : 'the command could not start'
      failed = undefined
      if (typeof found === 'string') failed = found
      else if (!found.ok) failed = isText(found.reason) ? found.reason : 'the command gave no reason'
      else {
        let told: Told | undefined
        try {
          told = toldIn(found)
        } catch {}
        if (told) good = { ...told, at: new Date(at).toISOString() }
        else failed = "the command's answer is not a whole Changelog"
      }
    })
  }

  return {
    /** What is known. A read begins when the page wants one now, or when the last began five minutes ago; one runs at a time. */
    ask(wanted: boolean): Shown {
      const at = now()
      // A last read that is still to come says that the clock was set back.
      if (!reading && !stopped && (wanted || began === undefined || at < began || at - began >= REGULAR_MS)) begin()
      return { repository: setup.repository, ...good, ...(failed === undefined ? {} : { failed }), ...(reading ? { reading: true } : {}) }
    },
    /** End the read that runs, and begin no other. */
    async stop(): Promise<void> {
      stopped = true
      reading?.stop('the dashboard was stopped')
      await reading?.ran
    },
  }
}

export type Changelogs = ReturnType<typeof changelogs>
