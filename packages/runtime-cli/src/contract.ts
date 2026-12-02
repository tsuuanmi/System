/**
 * What other packages may import from `@system/runtime-cli` (ADR-0017 decision 1): a type only. What runs an attempt of a process
 * (the lifecycle, the workspace, the spawner, redaction, Node discovery) is `@system/attempt`, which the web Runtime and the verifiers import.
 */
export type { QuotaReport } from './quota.ts'
