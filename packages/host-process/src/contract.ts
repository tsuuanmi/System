/** What the app reads of the Host process row: the `hostProcess` service behind `system host`. */
// Loads cordis before the augmentation below, or `Context` loses its own methods in a program that has this file first.
import type {} from '@deepseek-ai/cordis'
export interface HostProcessService {
  /** Be the Host of this home: take the lock, serve the table, and stop on SIGTERM or SIGINT (status 0) or on new code on disk (`UPGRADE_EXIT`). */
  run(): Promise<number>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    hostProcess: HostProcessService
  }
}
