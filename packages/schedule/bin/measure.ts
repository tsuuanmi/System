/** Read-only measurements of the Schedule admission cohort, through the client contract, and of the files of the Host home. */
import { lstatSync, readdirSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import type { Result } from '@system/api'
import { call, socketPath } from '@system/api/socket'

const ids = ['unanswered', 'first-failure', 'unreported', 'duration-p95', 'growth'] as const
type Measurement = { value: number; source: string } | { unknown: string }
const result: Record<string, Measurement> = {}
const unknown = (reason: string) => {
  for (const id of ids) result[id] = { unknown: reason }
}

/** The due times of the window that have neither a Work nor a record. One Schedule that cannot tell makes the sum unknown. */
function unreportedOf(report: Result<'work.report'>, source: string): Measurement {
  const { dueTimes } = report
  if (!dueTimes) return { unknown: 'the Host does not report the due times of its Schedules' }
  const without = report.schedules
    .filter((schedule) => !dueTimes.some((entry) => entry.name === schedule.name))
    .map((schedule) => `${schedule.name}: it has Works in the window and no state file`)
  const reasons = [...without, ...dueTimes.flatMap((entry) => (entry.unknown === undefined ? [] : [`${entry.name}: ${entry.unknown}`]))]
  if (reasons.length) return { unknown: reasons.join('; ') }
  const due = dueTimes.reduce((sum, entry) => sum + (entry.due ?? 0), 0)
  if (due === 0) return { unknown: 'no Schedule had a due time in the window' }
  const missing = dueTimes.flatMap((entry) => (entry.unreportedAt ?? []).map((at) => `${entry.name} ${at}`))
  return {
    value: dueTimes.reduce((sum, entry) => sum + (entry.unreported ?? 0), 0),
    source: `${source}: dueTimes.unreported, of ${due} due times in the window, those with neither a Work nor a record${missing.length ? `; the first of each Schedule: ${missing.join(', ')}` : ''}`,
  }
}

/** Why Questions failed: the Schedules with a failure and the classes of their failed Works, with the steps at which those of class `other` failed, as counts, so it stays short. */
function whyOf(schedules: Result<'work.report'>['schedules'], field: 'unanswered' | 'firstFailures'): string {
  const failing = schedules.filter(
    (schedule) => schedule.firstFailures + schedule.failedPendingQuestions > 0 || Object.keys(schedule.failures ?? {}).length > 0,
  )
  if (failing.length === 0) return ''
  const bySchedule = `; ${field} by Schedule: ${failing.map((schedule) => `${schedule.name} ${schedule[field]} of ${schedule.questionsEnded} ended`).join(', ')}`
  if (failing.some((schedule) => !schedule.failures)) return `${bySchedule}; the Host does not report the classes of failure`
  const summed = (counts: Array<Record<string, number>>) => {
    const sums = new Map<string, number>()
    for (const [name, works] of counts.flatMap(Object.entries<number>)) sums.set(name, (sums.get(name) ?? 0) + works)
    return [...sums]
      .sort()
      .map(([name, works]) => `${name} ${works}`)
      .join(', ')
  }
  const byClass = `${bySchedule}; failed Works of the Schedules by class: ${summed(failing.map((schedule) => schedule.failures!))}`
  const others = failing.filter((schedule) => schedule.failures!.other)
  if (others.length === 0) return byClass
  if (others.some((schedule) => !schedule.otherSteps)) return `${byClass}; the Host does not report the steps of other`
  return `${byClass}; other at ${summed(others.map((schedule) => schedule.otherSteps!))}`
}

/**
 * A file that was not made, linked or written since the window began has an older status-change time, so the whole size
 * of every other file is never less than what the files still there grew. Moving a directory changes no time of the files
 * in it, so those that were made elsewhere before the window are not seen.
 */
function growthOf(home: string, since: number, end: number): Measurement {
  const until = Math.min(end, Date.now())
  if (until <= since) return { unknown: 'the window has not begun' }
  const seen = new Set<string>()
  const made = { bytes: 0, files: 0 }
  const changed = { bytes: 0, files: 0 }
  const after = { bytes: 0, files: 0 }
  let unrecorded: string | undefined
  /** A file removed during the walk is as one removed before it. */
  const present = <T>(read: () => T): T | undefined => {
    try {
      return read()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  const visit = (directory: string) => {
    for (const entry of (directory === home ? readdirSync(home, { withFileTypes: true }) : present(() => readdirSync(directory, { withFileTypes: true }))) ??
      []) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        visit(path)
        continue
      }
      const stat: Stats | undefined = present(() => lstatSync(path))
      if (!stat) continue
      // Node gives 0 where the file system records no time of creation, such as a tmpfs on Linux 5.4.
      if (stat.birthtimeMs === 0) unrecorded ??= path
      if (stat.ctimeMs < since) continue
      if (stat.nlink > 1) {
        const inode = `${stat.dev}:${stat.ino}`
        if (seen.has(inode)) continue
        seen.add(inode)
      }
      const group = stat.birthtimeMs >= until ? after : stat.birthtimeMs >= since ? made : changed
      group.bytes += stat.size
      group.files++
    }
  }
  let store: Stats | undefined
  try {
    visit(home)
    store = present(() => lstatSync(join(home, 'state.sqlite')))
  } catch (error) {
    return { unknown: `the Host home could not be read: ${(error as Error).message}` }
  }
  if (!store) return { unknown: `the Host home ${home} holds no store, state.sqlite, so it does not show what the Host wrote in the window` }
  if (unrecorded !== undefined)
    return {
      unknown: `the file system of ${unrecorded} records no time of creation, so the files made in the window, before it and after it cannot be told apart`,
    }
  const size = (group: typeof made) => `${group.bytes} bytes in ${group.files} ${group.files === 1 ? 'file' : 'files'}`
  const skipped = `${size(after)} made after the window ended are skipped`
  // A copy of a home holds only files made when it was copied: after the window, it shows nothing of what grew in it.
  if (store.birthtimeMs >= until)
    return {
      unknown: `the store ${join(home, 'state.sqlite')} was made after the window ended, as in a copy of a home, so the home does not hold the window; ${skipped}`,
    }
  const days = (until - since) / 86_400_000
  return {
    value: (made.bytes + changed.bytes) / 1e9 / days,
    source: `sizes of the files in ${home}, over ${days.toFixed(3)} days (GB/day): ${size(made)} made in the window, a copy made then counted whole, and ${size(changed)} made before the window and changed since, counted whole, which is up to that much too much; what was deleted in the window is not subtracted, which is too much; ${skipped}; files deleted after the window ended, older files in a directory moved into the home from elsewhere, directories and the rounding to disk blocks are not counted, which is too little`,
  }
}

const { SYSTEM_HOME: home, SYSTEM_SINCE: since, SYSTEM_UNTIL: until } = process.env
if (!home || !since || !until || !Number.isFinite(Date.parse(since)) || !Number.isFinite(Date.parse(until)) || Date.parse(since) >= Date.parse(until)) {
  unknown('SYSTEM_HOME and an ordered ISO window in SYSTEM_SINCE and SYSTEM_UNTIL are required')
} else {
  try {
    const report = await call(socketPath(home), 'work.report', { since, until })
    const source = `work.report since=${since} until=${until}`
    const ended = report.schedules.reduce((sum, schedule) => sum + schedule.questionsEnded, 0)
    const pending = report.schedules.reduce((sum, schedule) => sum + schedule.pendingQuestions, 0)
    const failedPending = report.schedules.reduce((sum, schedule) => sum + schedule.failedPendingQuestions, 0)
    const counts = `${ended} Questions ended and ${pending} still pending in the window; ${failedPending} failed first Works still pending`
    for (const [id, field] of [
      ['unanswered', 'unanswered'],
      ['first-failure', 'firstFailures'],
    ] as const) {
      result[id] =
        ended === 0
          ? { unknown: `no Schedule Question ended in the admission window: ${counts}` }
          : {
              value: (100 * report.schedules.reduce((sum, schedule) => sum + schedule[field], 0)) / ended,
              source: `${source}: schedules.${field} / schedules.questionsEnded (percent); ${counts}${whyOf(report.schedules, field)}`,
            }
    }
    const running = report.schedules.reduce((sum, schedule) => sum + schedule.running, 0)
    const durations = `${report.scheduleDuration.count} ended Works; ${running} Schedule Works still running`
    result['duration-p95'] =
      report.scheduleDuration.p95Ms === undefined
        ? { unknown: `no ended Schedule Work has a duration in the admission window; ${durations}` }
        : {
            value: report.scheduleDuration.p95Ms / 60_000,
            source: `${source}: scheduleDuration.p95Ms / 60000 (minutes); ${durations}`,
          }
    result.unreported = unreportedOf(report, source)
  } catch (error) {
    unknown(`the Host report could not be read: ${(error as Error).message}`)
  }
  result.growth = growthOf(home, Date.parse(since), Date.parse(until))
}
console.log(JSON.stringify(result))
