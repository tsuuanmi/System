/** Placeholder until the ledger and the controller land in this branch: the `work` service's type, for the rows that register with it. */
import type {} from '@deepseek-ai/cordis'
import type { Registry } from './ports.ts'

export type { Check, CheckPort, CheckRequest, CheckResult, Registry, WorkerPort, WorkerRequest, WorkerResult } from './ports.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    work: Registry
  }
}
