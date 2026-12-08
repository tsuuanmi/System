export interface UpdateDeps {
  install: string
  cli: string
  origin: string
  run(command: string, args: string[], cwd?: string): Promise<{ status: number; stdout: string }>
  /** The user's home (HOME): where the skill item-line is linked; unset, it is not. */
  home?: string
  mkdir?(path: string): void
  write(path: string, text: string, mode?: number): void
  read(path: string): string | undefined
  remove(path: string): void
  exists(path: string): boolean
  readlink(path: string): string | undefined
  switchLink(path: string, target: string): void
  releases(): string[]
  /** True when a Host runs `release`; calls `other` when a Host of another release answers instead (it is draining). */
  probe(release: string, other?: () => void): Promise<boolean>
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
export function hasAfterInstall(yamlText: string): Promise<boolean>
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
