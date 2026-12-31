/** The Schedules and their Questions as the page shows them, of what the Host answers to `schedule.list`. */
import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError, type Result } from '@system/api'
import { pairOf } from '@system/api/questions'
import { refused, shown, type Schedules } from './schedules.ts'

/** The most files of one Schedule the page is given; the rest are counted. */
export const MOST_LISTED = 200
type Listed = Result<'schedule.list'>['schedules'][number]
type Asked = { topic: string } & ({ title: string; why?: string } | { file: string; why: string })
/**
 * The turn of a Schedule in use: its Questions from the one after the last asked, round to that one, each with its next
 * time where that can be told, or why the Host stops at it; how many more there are; and the files that are none. Each has its
 * topic. `weekly` is where the calendar tells it: on average how often in a week the same Question comes, and on how many
 * days of a week the Schedule asks.
 */
export type Turn = { name: string } & (
  | { failed: string }
  | {
      nextAt?: string
      weekly?: { each: number; days: number }
      questions: (Asked & { at?: string })[]
      more?: number
      refused: { file: string; why: string; topic: string }[]
      resting: number
    }
)
export const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The names that end in `.yml`, in the order the Host asks them; none without a directory. */
export const ymls = (directory: string | undefined) =>
  directory === undefined
    ? []
    : readdirSync(directory)
        .filter((file) => file.endsWith('.yml'))
        .sort()

/** A directory below one that is checked. It is no link. */
export function below(parent: string, part: string): string | undefined {
  const path = join(parent, part)
  const found = lstatSync(path, { throwIfNoEntry: false })
  if (!found) return undefined
  if (found.isDirectory()) return path
  throw refused(`the directory ${part} is a link to another place, or no directory`)
}

/** The topic that a file name gives, by the rule of `@system/reports` (`namesOf`): one that is no `<topic>--<question>` is of the topic named as the Schedule. */
const topicOf = (file: string, schedule: string) => pairOf(file)?.topic ?? schedule

/** The day of a time in the time zone of the machine, counted from one that is the same for all. */
const dayOf = (time: string) => {
  const at = new Date(time)
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000
}

/**
 * How many of these times, in their order, a week has on average, and how many days with one; nothing for fewer than two. The
 * first and the last day may be cut, so the whole weeks between them are counted. Where there is none, as with a time each
 * quarter of an hour, a week is taken to go on as the times do.
 */
function weekOf(times: string[]): { times: number; days: number } | undefined {
  if (times.length < 2) return undefined
  const days = times.map(dayOf)
  const [first, last] = [days[0]!, days.at(-1)!]
  const weeks = Math.floor((last - first - 1) / 7)
  if (weeks > 0) {
    const whole = days.filter((day) => day > first && day <= first + weeks * 7)
    return { times: whole.length / weeks, days: new Set(whole).size / weeks }
  }
  const span = (Date.parse(times.at(-1)!) - Date.parse(times[0]!)) / 604_800_000
  return { times: (times.length - 1) / span, days: (new Set(days).size / (last - first + 1)) * 7 }
}

/** `list` asks the Host for its Schedules, and gives up in time. */
export function createQuestions(schedules: Schedules, list: () => Promise<Result<'schedule.list'>>) {
  /** What the Host answered last, for while it does not answer. */
  let last: Listed[] | undefined

  /** The times of each cadence. They hold until the first of them has passed. */
  const elapses = new Map<unknown, { until: number; times: Promise<string[]> }>()
  /** The next times of `at`; none where the calendar does not tell, which is asked again after a minute. */
  function timesOf(at: unknown): Promise<string[]> {
    for (const [key, { until }] of elapses) if (schedules.now() >= until) elapses.delete(key)
    const known = elapses.get(at)
    if (known) return known.times
    const asked = {
      until: Infinity,
      times: schedules
        .times(at, MOST_LISTED)
        .catch((): string[] => [])
        .then((times) => {
          asked.until = times.length ? Date.parse(times[0]!) : schedules.now() + 60_000
          return times
        }),
    }
    elapses.set(at, asked)
    return asked.times
  }

  async function turn({ name, at, nextAt, questions, omitted = 0, unknown }: Listed): Promise<Turn> {
    const files = questions.filter((one) => !one.resting)
    // Those that rest are only counted, so what is not known of them alone is not said.
    if (unknown !== undefined && !files.length) return { name, failed: unknown }
    const resting = questions.length - files.length
    const asked: Asked[] = []
    const refused: { file: string; why: string; topic: string }[] = []
    // The place of the first that the Host refuses at admission: it asks that one again each time, and none after it.
    let stop = Infinity
    for (const { file, title, refusal, unread } of files.slice(0, MOST_LISTED)) {
      const topic = topicOf(file, name)
      if (unread) asked.push({ file, why: `${refusal}${unread === 'link' ? ', which the page does not read' : ''}`, topic })
      else if (title === undefined) refused.push({ file, why: refusal!, topic })
      else if (refusal === undefined || stop < Infinity) asked.push({ title, topic })
      else {
        stop = asked.length
        asked.push({ title, topic, why: shown(`the Host refuses it, and asks none after it: ${refusal}`) })
      }
    }
    // The Host leaves out the last of its list, where those that rest are.
    const more = Math.max(0, files.length - MOST_LISTED) + (resting ? 0 : omitted)
    // With more files than are read, how many of them have a turn is not known.
    const times = asked.length && !more ? await timesOf(at) : []
    const week = stop === Infinity ? weekOf(times) : undefined
    const ahead = nextAt !== undefined && Date.parse(nextAt) > schedules.now()
    // The times after the stored one follow it only where the calendar gives that one too.
    const follow = ahead && times[0] !== undefined && Date.parse(times[0]) === Date.parse(nextAt)
    return {
      name,
      ...(nextAt === undefined ? {} : { nextAt }),
      ...(week && { weekly: { each: week.times / asked.length, days: week.days } }),
      questions: asked.map((one, n) => {
        const at = n >= stop ? undefined : n === 0 ? (ahead ? nextAt : undefined) : follow ? times[n] : undefined
        return at === undefined ? one : { ...one, at }
      }),
      ...(more ? { more } : {}),
      refused,
      resting: resting && resting + omitted,
    }
  }

  /** The entries of the settings with the turn of each; `failed` says why they are not known. */
  return async (): Promise<{ entries: { name: string; project?: string | undefined; paused?: true }[]; turns: Turn[]; failed?: string }> => {
    let failed: string | undefined
    try {
      last = (await list()).schedules
    } catch (error) {
      // The Host answered that the settings cannot be read now.
      if (error instanceof ApiError && error.code === 'refused') last = undefined
      if (!last) failed = (error as Error).message
    }
    const listed = last ?? []
    return {
      entries: listed.map(({ name, project, paused }) => ({ name, project, ...(paused ? { paused } : {}) })),
      turns: await Promise.all(listed.map(turn)),
      ...(failed === undefined ? {} : { failed }),
    }
  }
}
