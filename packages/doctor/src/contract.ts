/** What other rows and the app read of the doctor: the report, its formats and the `doctor` service (ADR-0017). */
import type { RowStatus, StorageStatus } from './doctor.ts'
import type { StoreReport } from './store-check.ts'

export * from './doctor.ts'
export * from './store-check.ts'

/** What `system doctor` asks of the composition. */
export interface DoctorService {
  rows(): RowStatus[]
  probeStorage(): Promise<StorageStatus>
  /** Walk every Work record and Artifact of the home, read-only (`doctor --store`). */
  checkStore(): Promise<StoreReport>
  /** Why the profile cannot start this Host (rows to move, ADR-0018); undefined when it can. */
  profileProblem(): string | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    doctor: DoctorService
  }
}
