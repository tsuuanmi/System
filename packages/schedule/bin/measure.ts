/** Read-only measurements of the Schedule admission cohort, through the client contract, and of the files of the Host home. */
import { lstatSync, readdirSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import type { Result } from '@system/api'
import { call, socketPath } from '@system/api/socket'

const ids = ['unanswered', 'first-failure', 'unreported', 'duration-p95', 'growth'] as const
type Measurement = { value: number; source: string } | { unknown: string }
const result: Record<string, Measurement> = {}
const unknown = (reason: string) => { for (const id of ids) result[id] = { unknown: reason } }

/** The due times of the window that have neither a Work nor a record. One Schedule that cannot tell makes the sum unknown. */
function unreportedOf(report: Result<'work.report'>, source: string): Measurement {
  const { dueTimes } = report
  if (!dueTimes) return { unknown: 'the Host does not report the due times of its Schedules' }
  const without = report.schedules.filter(schedule => !dueTimes.some(entry => entry.name === schedule.name)).map(schedule => `${schedule.name}: it has Works in the window and no state file`)
  const reasons = [...without, ...dueTimes.flatMap(entry => entry.unknown === undefined ? [] : [`${entry.name}: ${entry.unknown}`])]
  if (reasons.length) return { unknown: reasons.join('; ') }
  const due = dueTimes.reduce((sum, entry) => sum + (entry.due ?? 0), 0)
  if (due === 0) return { unknown: 'no Schedule had a due time in the window' }
  const missing = dueTimes.flatMap(entry => (entry.unreportedAt ?? []).map(at => `${entry.name} ${at}`))
  return {
    value: dueTimes.reduce((sum, entry) => sum + (entry.unreported ?? 0), 0),
    source: `${source}: dueTimes.unreported, of ${due} due times in the window, those with neither a Work nor a record${missing.length ? `; the first of each Schedule: ${missing.join(', ')}` : ''}`,
  }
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
  let files = 0
  /** A file removed during the walk is as one removed before it. */
  const present = <T>(read: () => T): T | undefined => {
    try { return read() } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  const visit = (directory: string) => {
    for (const entry of (directory === home ? readdirSync(home, { withFileTypes: true }) : present(() => readdirSync(directory, { withFileTypes: true }))) ?? []) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) { visit(path); continue }
      const stat: Stats | undefined = present(() => lstatSync(path))
      if (!stat) continue
      files++
      if (stat.ctimeMs < since || stat.birthtimeMs >= until) continue
      if (stat.nlink > 1) {
        const inode = `${stat.dev}:${stat.ino}`
        if (seen.has(inode)) continue
        seen.add(inode)
      }
      const group = stat.birthtimeMs >= since ? made : changed
      group.bytes += stat.size
      group.files++
    }
  }
  try { visit(home) } catch (error) {
    return { unknown: `the Host home could not be read: ${(error as Error).message}` }
  }
  if (files === 0) return { unknown: `the Host home ${home} holds no files` }
  const days = (until - since) / 86_400_000
  const size = (group: typeof made) => `${group.bytes} bytes in ${group.files} ${group.files === 1 ? 'file' : 'files'}`
  return {
    value: (made.bytes + changed.bytes) / 1e9 / days,
    source: `sizes of the files in ${home}, over ${days.toFixed(3)} days (GB/day): ${size(made)} made in the window, and ${size(changed)} made before the window and changed since, counted whole, which is up to that much too much; what was deleted in the window is not subtracted, which is too much; files deleted after the window ended, older files in a directory moved into the home from elsewhere, directories and the rounding to disk blocks are not counted, which is too little`,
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
    for (const [id, field] of [['unanswered', 'unanswered'], ['first-failure', 'firstFailures']] as const) {
      result[id] = ended === 0 ? { unknown: `no Schedule Question ended in the admission window: ${counts}` } : {
        value: 100 * report.schedules.reduce((sum, schedule) => sum + schedule[field], 0) / ended,
        source: `${source}: schedules.${field} / schedules.questionsEnded (percent); ${counts}`,
      }
    }
    const running = report.schedules.reduce((sum, schedule) => sum + schedule.running, 0)
    const durations = `${report.scheduleDuration.count} ended Works; ${running} Schedule Works still running`
    result['duration-p95'] = report.scheduleDuration.p95Ms === undefined ? { unknown: `no ended Schedule Work has a duration in the admission window; ${durations}` } : {
      value: report.scheduleDuration.p95Ms / 60_000, source: `${source}: scheduleDuration.p95Ms / 60000 (minutes); ${durations}`,
    }
    result.unreported = unreportedOf(report, source)
  } catch (error) {
    unknown(`the Host report could not be read: ${(error as Error).message}`)
  }
  result.growth = growthOf(home, Date.parse(since), Date.parse(until))
}
console.log(JSON.stringify(result))
