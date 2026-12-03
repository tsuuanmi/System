export interface RecordIo {
  read(path: string): string | undefined
  write(path: string, text: string): void
  remove(path: string): void
}
export const HOLD: string
export const PENDING: string
export const fileIo: RecordIo
export function isAlive(pid: number): boolean
export interface InstallRecord {
  commit: string
  previous?: string
  workflow?: string
  task?: string
  installCheck?: unknown
  updatePid?: number
  [step: string]: unknown
}
export interface Hold {
  commit: string
  pid: number
  since: string
}
export function readInstallRecord(io: Pick<RecordIo, 'read'>, install: string): { record?: InstallRecord; invalid?: string }
export function writeInstallRecord(io: Pick<RecordIo, 'write'>, install: string, record: InstallRecord): void
export function removeInstallRecord(io: Pick<RecordIo, 'remove'>, install: string): void
export function installCheckPending(record: InstallRecord): boolean
export function updateAlive(record: InstallRecord, alive?: (pid: number) => boolean): boolean
export function readHold(io: Pick<RecordIo, 'read'>, install: string): { hold?: Hold; invalid?: string }
export function writeHold(io: Pick<RecordIo, 'write'>, install: string, hold: Hold): void
export function removeHold(io: Pick<RecordIo, 'remove'>, install: string): void
export function holdAlive(hold: Hold, alive?: (pid: number) => boolean): boolean
