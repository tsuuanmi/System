export interface UpdateDeps {
  install: string
  cli: string
  origin: string
  run(command: string, args: string[], cwd?: string): Promise<{ status: number; stdout: string }>
  write(path: string, text: string, mode?: number): void
  read(path: string): string | undefined
  remove(path: string): void
  exists(path: string): boolean
  readlink(path: string): string | undefined
  switchLink(path: string, target: string): void
  releases(): string[]
  probe(release: string): Promise<boolean>
  sleep(ms: number): Promise<void>
  now(): number
  log(line: string): void
  waitMs: number
  /** `system update --to <release>` (Item revert-1): revert to this kept release instead of upgrading. */
  to?: string
  /** Path to the installed Host's systemd user unit (`unitPath(homedir())`), if any. */
  unit?: string
}
export function update(deps: UpdateDeps): Promise<number>
export const PENDING: string
export function hasAfterInstall(yamlText: string): Promise<boolean>
/** The hold an update asks of the Host from its first step until it ends (Item inst-2). */
export const HOLD: string
export interface FinishDeps {
  run: UpdateDeps['run']
  read: UpdateDeps['read']
  write: UpdateDeps['write']
  remove: UpdateDeps['remove']
  exists: UpdateDeps['exists']
  switchLink: UpdateDeps['switchLink']
  log: UpdateDeps['log']
  sleep?: UpdateDeps['sleep']
  now?: UpdateDeps['now']
  waitMs?: UpdateDeps['waitMs']
}
export function finishInstallCheck(deps: FinishDeps & { install: string }): Promise<boolean>
export function finishPending(deps: FinishDeps & { install: string; commit: string; alive(pid: number): boolean }): Promise<number>
