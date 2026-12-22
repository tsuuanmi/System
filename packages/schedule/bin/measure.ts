/** Read-only measurements of the Schedule admission cohort, through the client contract. */
import { call, socketPath } from '@system/api/socket'

const ids = ['unanswered', 'first-failure', 'unreported', 'duration-p95', 'growth'] as const
type Measurement = { value: number; source: string } | { unknown: string }
const result: Record<string, Measurement> = {}
const unknown = (reason: string) => { for (const id of ids) result[id] = { unknown: reason } }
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
    result.unreported = { unknown: 'host.status retains current Schedule trouble, not a period history of all missed or overrun Firings and their reports' }
    result.growth = { unknown: 'the Host retains no home-size snapshots at the window boundaries; daily growth cannot be measured' }
  } catch (error) {
    unknown(`the Host report could not be read: ${(error as Error).message}`)
  }
}
console.log(JSON.stringify(result))
