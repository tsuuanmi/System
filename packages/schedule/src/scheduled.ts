/** The Scheduled session: a Schedule file run as a Pass (or `--check`), every failure turned into stderr, one notifier line and exit 1. */
import { basename } from 'node:path'
import { dshHomeFromEnv } from '@system/work/contract'
import { errorLine, explain, type HostClient } from '@system/host/client'
import { carryCheck } from './check.ts'
import type { ItemsIo } from './io.ts'
import { notifyPass } from './notify.ts'
import { carryPass } from './pass.ts'
import { singleLine } from './report.ts'
import { readSchedule } from './schedule.ts'

/** How long a scheduled pass waits for the Host to answer before giving up (ADR-0020 decision 5). */
const SCHEDULE_HOST_WAIT_MS = 5 * 60_000

function positiveEnvMs(name: string): number | undefined {
  const raw = process.env[name]
  if (raw === undefined) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export interface CarryScheduleOptions {
  check?: boolean
  home?: string
  now?: () => Date
  waitForHostMs?: number
  waitIntervalMs?: number
}

/**
 * Run a Schedule file (`system items carry --schedule <file>` or `--check`, ADR-0020 decision 5):
 * waits up to 5 minutes for the Host on a pass (not on `--check`), and turns every failure on the
 * `--schedule` path (unparseable Schedule, Host not answering, uncaught error) into stderr, one
 * notifier line with the cause, and exit 1.
 */
export async function carrySchedule(host: HostClient, file: string, options: CarryScheduleOptions, io: ItemsIo): Promise<number> {
  const home = options.home ?? dshHomeFromEnv()
  const now = options.now ?? (() => new Date())
  try {
    const schedule = readSchedule(file)
    if (options.check) return await carryCheck(host, schedule.repositories, { home, now }, io)
    const waitForHostMs = options.waitForHostMs ?? positiveEnvMs('SYSTEM_SCHEDULE_HOST_WAIT_MS') ?? SCHEDULE_HOST_WAIT_MS
    const waitIntervalMs = options.waitIntervalMs ?? positiveEnvMs('SYSTEM_SCHEDULE_HOST_WAIT_INTERVAL_MS')
    return await carryPass(host, schedule.repositories, { maxParallel: schedule.maxParallel, home, now, waitForHostMs, waitIntervalMs, name: basename(file, '.yaml') || file }, io)
  } catch (error) {
    const explained = explain(error, home)
    const message = explained instanceof Error ? explained.message : String(explained)
    io.err(errorLine(explained))
    const date = now().toISOString().slice(0, 10)
    const name = basename(file, '.yaml') || file
    const line = options.check
      ? `${date} ${name}: check failed: ${singleLine(message)}`
      : `${date} ${name}: pass failed, cause: ${singleLine(message)}`
    await notifyPass(line, io)
    return 1
  }
}
