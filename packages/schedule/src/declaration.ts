/** What the settings and the state file of a Schedule may hold. A file of its own, so that a client checks both without the row and the Work service. */
import { operations, type Params, type Result } from '@system/api'
import { reportsRefusal } from '@system/work/workflows'

export interface Declaration {
  name: string
  project: string
  workflow: Params<'work.submit'>['workflow']
  at: string
  tier?: Params<'work.submit'>['tier']
  round?: number
  reports?: number
}
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The Schedules of the row's config, none when it is empty; it throws for one that does not fit. */
export function validateSchedules(config: unknown): Declaration[] {
  const raw = config ?? { schedules: [] }
  if (!isMap(raw) || Object.keys(raw).some(key => key !== 'schedules') || !Array.isArray(raw.schedules)) throw new Error('the config of the schedule row must hold only schedules, a list')
  const names = new Set<string>()
  return raw.schedules.map((value, index) => {
    const label = isMap(value) && typeof value.name === 'string' ? value.name : `at index ${index + 1} (unnamed)`
    const refuse = (reason: string): never => { throw new Error(`Schedule ${label}: ${reason}`) }
    if (!isMap(value)) return refuse('expected a map')
    for (const key of Object.keys(value)) if (!['name', 'project', 'workflow', 'at', 'tier', 'round', 'reports'].includes(key)) refuse(`unknown field ${key}`)
    for (const key of ['name', 'project', 'workflow', 'at']) if (typeof value[key] !== 'string' || !value[key].trim()) refuse(`${key} is required, a non-empty string`)
    if (typeof value.name !== 'string' || value.name.length > 40 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value.name)) refuse('name must be 1 to 40 lowercase letters or digits with single hyphens')
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(value.project as string)) refuse('project must be a Project name')
    if (!operations['work.submit'].params.shape.workflow.safeParse(value.workflow).success) refuse('workflow must name a Workflow')
    if (!operations['work.submit'].params.shape.tier.safeParse(value.tier).success) refuse('tier must be economy, standard or frontier')
    if (value.round !== undefined && (typeof value.round !== 'number' || !Number.isSafeInteger(value.round) || value.round < 1)) refuse('round must be a positive whole number')
    const wrong = value.reports === undefined ? undefined : reportsRefusal(value.workflow as string, value.reports)
    if (wrong !== undefined) refuse(wrong)
    if (names.has(value.name as string)) refuse('name is used twice')
    names.add(value.name as string)
    return value as unknown as Declaration
  })
}

type Request = Omit<Params<'work.submit'>, 'key'>
export interface Pending { firing: number; file: string; request: Request; retry?: boolean; due?: string; missedAt?: string }
type Trouble = NonNullable<Result<'host.status'>['schedules'][number]['trouble']>[number]
export type DueTimes = NonNullable<Result<'work.report'>['dueTimes']>[number]
/** Why no Firing was made on time for the due times from `since` through `until`. */
export type Gap = Omit<DueTimes['gaps'][number], 'message'> & { detail?: string }
export interface State {
  /** The expressions the Schedule ran under, each from the time it was adopted until it was replaced or the Schedule removed. */
  cadences?: { at: string; since: string; until?: string }[]
  gaps?: Gap[]
  /** Set when the time before it cannot be told: older records were dropped, or the file was written without a record. */
  recordedSince?: string
  /** The first due time not settled yet: `nextAt`, or while that is not known the last due time that was. */
  dueFrom?: string
  /** The digest of the fields that are not the record. A release that keeps no record changes them and leaves this. */
  seal?: string
  settledFiring?: number
  trouble?: Trouble[]
  skipped?: { since: string; count: number }
  next: number
  at?: string
  nextAt?: string
  lastQuestion?: string
  last?: Pending & { work: string; retryAsked?: boolean }
  pending?: Pending
  /** Both `reasons` in one text. A release that keeps no `reasons` changes only this. */
  reason?: string
  /** The files the last Firing refused while it asked another. It stays when a Work is admitted, which ends `reason`. */
  refusedFiles?: string
  /** Why no Firing was admitted, until one is, and why the next time is not known, until the calendar gives one. */
  reasons?: Reasons
}
export interface Reasons { firing?: string; calendar?: string }

/** A parser's own message quotes the file and every client reads a reason, so a fault is told by its kind and place only. */
export const fault = (kind: string, at?: { line: number; col: number }) => `${kind}${at ? ` at line ${at.line}, column ${at.col}` : ''}`

/** Whether a value read from a state file is what the Schedule can use. An absent field is read as `undefined`. */
type Shape = (value: unknown) => boolean
const text: Shape = value => typeof value === 'string'
const flag: Shape = value => typeof value === 'boolean'
const time: Shape = value => typeof value === 'string' && !Number.isNaN(Date.parse(value))
const whole: Shape = value => Number.isSafeInteger(value) && (value as number) >= 0
const optional = (shape: Shape): Shape => value => value === undefined || shape(value)
const listOf = (shape: Shape): Shape => value => Array.isArray(value) && value.every(shape)
/** A map with these fields. Others are no fault: another release may write them. */
const mapOf = (fields: Record<string, Shape>): Shape => value => isMap(value) && Object.entries(fields).every(([key, shape]) => shape(value[key]))
const PENDING = {
  firing: whole, file: text, request: mapOf({ project: optional(text) }), retry: optional(flag), due: optional(time), missedAt: optional(time),
}
const STATE: Record<keyof State, Shape> = {
  cadences: optional(listOf(mapOf({ at: text, since: time, until: optional(time) }))),
  gaps: optional(listOf(mapOf({ kind: text, since: time, until: time, count: optional(whole), work: optional(text), detail: optional(text) }))),
  recordedSince: optional(time), dueFrom: optional(time), seal: optional(text), settledFiring: optional(whole),
  trouble: optional(listOf(mapOf({ kind: text, since: time, message: text, count: optional(whole), work: optional(text) }))),
  skipped: optional(mapOf({ since: time, count: whole })),
  next: whole, at: optional(text), nextAt: optional(time), lastQuestion: optional(text),
  last: optional(mapOf({ ...PENDING, work: text, retryAsked: optional(flag) })),
  pending: optional(mapOf(PENDING)),
  reason: optional(text), refusedFiles: optional(text),
  reasons: optional(mapOf({ firing: optional(text), calendar: optional(text) })),
}

/** The state that the contents of a state file hold; it throws for one that the Host refuses. */
export function stateOf(contents: string): State {
  let saved: unknown
  try { saved = JSON.parse(contents) } catch (error) {
    // The state holds the Question's text. The parser names a place only for some faults.
    const at = /\(line (\d+) column (\d+)\)$/.exec((error as Error).message)
    throw new Error(fault('SyntaxError', at ? { line: Number(at[1]), col: Number(at[2]) } : undefined))
  }
  const refusal = 'state is not one this Schedule wrote'
  if (!isMap(saved) || !STATE.next(saved.next)) throw new Error(refusal)
  // Only a name from the list above is told, never what the file holds.
  const wrong = Object.entries(STATE).find(([field, shape]) => !shape(saved[field]))
  if (wrong) throw new Error(`${refusal}: ${wrong[0]} has a wrong shape`)
  return saved as unknown as State
}
