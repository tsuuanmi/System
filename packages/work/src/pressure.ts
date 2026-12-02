/**
 * CPU pressure (psi-1): the share of the last 60 seconds some task waited for a CPU, from the kernel's pressure stall
 * information (`/proc/pressure/cpu`, "some avg60"). The Host opens no new attempt above `admission.maxCpuPressure`.
 */
import { readFileSync } from 'node:fs'

/** The default of `admission.maxCpuPressure`, in percent. */
export const DEFAULT_MAX_CPU_PRESSURE = 30

/** Reads the pressure in percent; undefined when the kernel does not offer it (no file, or an unreadable one). */
export type PressureReader = () => number | undefined

const PRESSURE_FILE = '/proc/pressure/cpu'

/** The "some avg60" of a `/proc/pressure/cpu` text, else undefined. */
export function parseCpuPressure(text: string): number | undefined {
  const value = /^some\b.*\bavg60=(\d+(?:\.\d+)?)/m.exec(text)?.[1]
  return value === undefined ? undefined : Number(value)
}

export const readCpuPressure: PressureReader = () => {
  try {
    return parseCpuPressure(readFileSync(PRESSURE_FILE, 'utf8'))
  } catch {
    return undefined
  }
}

/** The line `system doctor` prints. */
export function describeCpuPressure(read: PressureReader = readCpuPressure): string {
  const now = read()
  return now === undefined ? 'cpu pressure: not available' : `cpu pressure: ${now}%`
}

/** The reason recorded with a wait. */
export const cpuWaitReason = (percent: number): string => `cpu pressure ${Math.round(percent)}%`
