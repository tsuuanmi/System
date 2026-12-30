/**
 * The dashboard's edits of the Schedules: the entries of `schedules` in the config of the row `schedule` in
 * `<home>/cordis.patch.yml`. Only the entry asked for is changed or added, in the text of the file, so that every other byte
 * stays. A paused or deleted entry is kept, as it was written, in `ui/schedules-aside.yml`. Every file is read at each
 * call and no copy is kept; a write reads and writes without giving way to another, so two calls never cross.
 */
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Calendar } from '@system/schedule/calendar'
import {
  parsed,
  place,
  put,
  read,
  Refused,
  refused,
  settingsFile,
  shown,
  take,
  withEntry,
  withFields,
  workspacesOf,
  write,
  type Read,
  type Settings,
  type Step,
  type Taken,
} from '@system/schedule/settings-file'

/** The limits of `reports` of a research, as the Host has them: it refuses settings outside them. */
const MIN_REPORTS = 1
const MAX_REPORTS = 100
/** An entry kept aside. */
interface Aside extends Taken {
  id: string
  name: string
  as: 'paused' | 'deleted'
  since: string
}
interface Io {
  calendar?: Calendar
  now?: () => number
  step?: Step
}

const fieldsOf = (entry: Record<string, unknown>) => ({
  name: shown(entry.name)!,
  project: shown(entry.project),
  workflow: shown(entry.workflow),
  at: shown(entry.at),
  reports: typeof entry.reports === 'number' && Number.isFinite(entry.reports) ? entry.reports : undefined,
})
const entryOf = (kept: Pick<Aside, 'block'>) => (parsed(kept.block, 'an entry kept aside').value as Record<string, unknown>[])[0]!

export function createSchedules(home: string, { calendar, now = Date.now, step = () => {} }: Io = {}) {
  const { open, there, saving, times } = settingsFile(home, { calendar, now, step })
  const asideFile = join(home, 'ui', 'schedules-aside.yml')

  function readAside(): { before: Read | undefined; kept: Aside[] } {
    const what = 'ui/schedules-aside.yml'
    const before = read(asideFile, what)
    if (!before) return { before, kept: [] }
    const value = parsed(before.bytes.toString(), what).value as { aside?: Aside[] } | null
    const texts = ['id', 'name', 'as', 'since', 'lead', 'trail', 'above', 'below', 'block'] as const
    if (!Array.isArray(value?.aside) || !value.aside.every((one) => texts.every((key) => typeof one?.[key] === 'string') && Number.isInteger(one.indent)))
      throw refused(`${what} is not as the dashboard wrote it`)
    return { before, kept: value.aside }
  }

  function writeAside(kept: Aside[], before: Read | undefined): void {
    mkdirSync(dirname(asideFile), { recursive: true, mode: 0o700 })
    // JSON is YAML, and keeps every byte of a text.
    write(asideFile, 'ui/schedules-aside.yml', `${JSON.stringify({ aside: kept }, null, 2)}\n`, before, 0o600, () => step('aside'))
  }

  /**
   * What the state file of a Schedule that is kept aside tells of what the Host does as it is taken up or put back.
   * `due`: the time it stored as the next, which fires at once when it has passed, and is kept only under the same `at`
   * and while no pending request was made for it.
   * `pending`: a request still to be sent, which goes at once. `retry`: the last Work may have failed, and is then asked
   * again at once. Nothing where the Host would refuse the file, or it cannot be read.
   */
  function resumedOf({ name, project, at }: Record<string, unknown>): { due?: string; pending?: true; retry?: true } {
    if (typeof name !== 'string' || !/^[a-z0-9-]+$/.test(name)) return {}
    try {
      interface Request {
        request?: { project?: unknown }
        firing?: unknown
        retry?: unknown
        retryAsked?: unknown
        due?: unknown
      }
      const state = JSON.parse(read(join(home, 'schedules', `${name}.json`), 'the state of the Schedule')?.bytes.toString() ?? 'null') as {
        next?: unknown
        at?: unknown
        nextAt?: unknown
        pending?: Request
        last?: Request
        settledFiring?: unknown
      } | null
      if (!Number.isSafeInteger(state?.next) || (state!.next as number) < 0) return {}
      const { nextAt, pending, last, settledFiring } = state!
      // The Host drops the stored time with the answer to the request that was made for it.
      const spent = pending !== undefined && !pending.retry && pending.due === nextAt
      const due = !spent && state!.at === at && typeof nextAt === 'string' && !Number.isNaN(Date.parse(nextAt)) ? nextAt : undefined
      // The Host drops a request for another Project, and asks nothing again in one.
      const sends = pending !== undefined && pending.request?.project === project
      const retry = !pending && last !== undefined && !last.retry && !last.retryAsked && last.request?.project === project && settledFiring !== last.firing
      return { ...(due === undefined ? {} : { due }), ...(sends ? { pending: true } : {}), ...(retry ? { retry: true } : {}) }
    } catch {
      return {}
    }
  }

  /** Whether a kept entry is one that the settings hold, as after a stop between the two writes. */
  function held(entries: Settings['entries']) {
    const named = new Map(entries.map((entry) => [entry?.name, entry]))
    return (kept: Aside) => {
      try {
        return named.has(kept.name) && isDeepStrictEqual(entryOf(kept), named.get(kept.name))
      } catch {
        return false
      }
    }
  }

  const check = (at: unknown) => times(at, 3)

  return {
    home,
    step,
    now,
    check,
    times,

    /** The entries as the settings have them now. */
    entries: (): Record<string, unknown>[] => open().settings.entries,

    /** The entry of this name, as the settings have it now. */
    entry(name: unknown): Record<string, unknown> {
      const { settings } = open()
      return settings.entries[place(settings, name)]!
    },

    /** The write, still to be made, of the settings with this entry at the end of the list; none where they hold this very entry. */
    adding(entry: { name: string; project: string; workflow: string; at: string }): (() => void) | undefined {
      const opened = open()
      const { settings } = opened
      const there = settings.entries.find((one) => one?.name === entry.name)
      if (there) {
        if (isDeepStrictEqual(there, entry)) return undefined
        throw refused('name: the settings have a Schedule of this name')
      }
      if (readAside().kept.some((kept) => kept.name === entry.name))
        throw refused('name: a paused or deleted Schedule has this name: put it back, or take another')
      // One taken out of the settings by hand leaves its state, which the Host takes up: a stored time that has passed fires at once.
      if (lstatSync(join(home, 'schedules', `${entry.name}.json`), { throwIfNoEntry: false }))
        throw refused('name: the Host home has a state file of this name: take another name')
      if (!workspacesOf(settings).includes(entry.project)) throw refused(`project: ${entry.project} is not a workspace of this Host`)
      return saving(opened, withEntry(opened, entry), [...settings.entries, entry])
    },

    /** The entries of the settings, those kept aside, and the Projects that a new Schedule can be of; `failed` says why the entries are not known. */
    view() {
      let failed: string | undefined
      const tried = <T>(run: () => T): T | undefined => {
        try {
          return run()
        } catch (error) {
          failed ??= error instanceof Refused ? error.message : 'the Schedules could not be read'
        }
      }
      // A home without the file, or without the row, has no Schedule of its own.
      const settings = tried(there)
      const inSettings = held(settings?.entries ?? [])
      const aside =
        tried(() =>
          readAside()
            .kept.filter((kept) => !inSettings(kept))
            .flatMap(
              (kept) =>
                tried(() => {
                  const entry = entryOf(kept)
                  return [{ ...fieldsOf(entry), id: kept.id, as: kept.as, since: kept.since, ...resumedOf(entry) }]
                }) ?? [],
            ),
        ) ?? []
      const entries = (settings?.entries ?? []).filter((entry) => typeof entry?.name === 'string').map(fieldsOf)
      return { entries, aside, workspaces: settings ? workspacesOf(settings) : [], ...(failed === undefined ? {} : { failed }) }
    },

    /** Change `at`, and `reports` when it is given: a number sets it, and null takes it out. `was` is what the operator saw of the two. */
    async change(name: unknown, at: unknown, reports?: unknown, was?: { at?: unknown; reports?: unknown }): Promise<void> {
      // Before the file is read, so that nothing gives way between its read and its write.
      await check(at)
      const opened = open()
      const n = place(opened.settings, name)
      const now = fieldsOf(opened.settings.entries[n]!)
      if (was && (was.at !== now.at || was.reports !== now.reports))
        throw refused('this Schedule was changed in the settings since the page read what this dialog shows: open it again')
      const { workflow, reports: had } = opened.settings.entries[n]!
      if (reports === null) {
        // The page shows such a value as an empty field, which asks for nothing to be taken out.
        if (had !== undefined && now.reports === undefined) throw refused('reports of this entry is written in a way that is changed by hand only')
      } else if (reports !== undefined) {
        if (workflow !== 'research') throw refused('reports: only a research Schedule asks for reports')
        if (!Number.isInteger(reports) || (reports as number) < MIN_REPORTS || (reports as number) > MAX_REPORTS)
          throw refused(`reports: expected a whole number from ${MIN_REPORTS} to ${MAX_REPORTS}`)
      }
      const { text, entry } = withFields(opened, n, { at: at as string, reports: reports as number | null | undefined })
      const save = text === opened.text ? undefined : saving(opened, text, opened.settings.entries.with(n, entry))
      // A copy of this entry that a stop left would, once the entry differs, read as paused beside it.
      const aside = readAside()
      const inSettings = held(opened.settings.entries)
      const left = aside.kept.filter((kept) => kept.name !== name || !inSettings(kept))
      if (left.length !== aside.kept.length) writeAside(left, aside.before)
      save?.()
    },

    /** Take an entry out of the settings and keep it: first it is kept, then it goes. */
    setAside(name: unknown, as: Aside['as']): void {
      const opened = open()
      const n = place(opened.settings, name)
      const taken = take(opened.text, opened.settings, n)
      const aside = readAside()
      // Kept aside, its lines are read by themselves.
      let alone: unknown
      try {
        alone = entryOf(taken.kept)
      } catch {
        // Said below.
      }
      if (!isDeepStrictEqual(alone, opened.settings.entries[n]))
        throw refused('this entry does not stand alone, such as with an alias of another one: change it by hand')
      const inSettings = held(opened.settings.entries)
      const others = aside.kept.filter((kept) => kept.name !== name || !inSettings(kept))
      const save = saving(opened, taken.text, opened.settings.entries.toSpliced(n, 1))
      writeAside([...others, { id: randomUUID(), name: name as string, as, since: new Date(now()).toISOString(), ...taken.kept }], aside.before)
      save()
    },

    /** Put a kept entry back: first it is in the settings, then it is no longer kept. */
    restore(id: unknown): void {
      const aside = readAside()
      const kept = aside.kept.find((one) => one.id === id)
      if (!kept) throw refused('this entry is no longer kept aside')
      const opened = open()
      const entry = entryOf(kept)
      if (opened.settings.entries.some((one) => one?.name === entry.name))
        throw refused('the name of this Schedule has an entry again, which is not overwritten')
      const back = put(opened.text, opened.settings, kept)
      saving(opened, back.text, opened.settings.entries.toSpliced(back.n, 0, entry))()
      writeAside(
        aside.kept.filter((one) => one.id !== id),
        aside.before,
      )
    },
  }
}
export type Schedules = ReturnType<typeof createSchedules>
