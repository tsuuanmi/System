/**
 * What other packages may import from `@system/work` (ADR-0017 decision 1, part 1): the kinds, tiers, ids, schemas, errors and
 * small helpers they share, the types of the registry's ports, and the services' place in `Context`.
 * It imports no plugin entry and opens no service.
 */
// A type re-export, not a side-effect import: it is erased from the JavaScript, so loading the contract loads no DSH module (ADR-0022 decision 3: the thin client boots no DSH),
// and the emitted contract.d.ts still imports the module the augmentation below merges into (consumers lose `Context.get` without it).
import type { Context as DshContext } from '@deepseek-ai/cordis'
export type { DshContext }
// The service types come by the package's own name (its built entry), so this source and the built contract.d.ts name the same
// declarations: the repository's one typecheck sees both, and two nominal classes (private members) are never the same type.
import type { Capabilities, WorkService } from '@system/work'

export { TASK_KIND, GIT_TREE_KIND } from './kinds.ts'
export { exists, localRef, remoteRef, repoRef, tip, type RepoRef } from './refs.ts'
export {
  batchPattern,
  branchRef,
  BATCH_SHAPE,
  DEFAULTS as REPOSITORY_DEFAULTS,
  parseRepositoryConfig,
  repositoryConfig,
  type RepositoryConfig,
} from './repository.ts'
export { CONVERSATION_KIND } from './conversation.ts'
export { LOCKED_REASON } from './headroom.ts'
export { TIERS, requestedTier, tierCapability, writesRepository } from './registry.ts'
export type {
  WorkerPort,
  WorkerStatus,
  AccountListing,
  AccountView,
  SignInStep,
  SignInReport,
  RemoteSignIn,
  RecheckReport,
  VerifierPort,
  EffectPort,
} from './registry.ts'
export { profileMigration, profileMigrationOfFiles } from './profile-migration.ts'
export { callerSchema, fold, TERMINAL, type WorkEvent } from './record.ts'
export {
  traceWork,
  citationSupport,
  type CitationSupport,
  type AttemptLogTrace,
  type FailedCheckTrace,
  type TraceEntry,
  type TraceStore,
  type WorkTrace,
} from './trace.ts'
export { ITEM_ID } from './status-parse.ts'
export { itemSchema, newItemSchema, type ItemFile } from './item.ts'
export { WorkError, AnchorError, ItemFinishedError } from './errors.ts'
export { WorkflowError } from './workflow.ts'
export { pin, fetchOrigin } from './git.ts'
export { dshHome, dshHomeFromEnv, installDir, systemPath } from './home.ts'
export { describeCpuPressure } from './pressure.ts'
export { isAccountRetryableOutside } from './outside.ts'
export { failureSchema, flakySchema, type FlakyFields, FAILURE_KINDS, FAILURE_VERSION, type FailureFields, type FailureKind } from './failure.ts'
export { CLOCKS, CLOCK_TABLE } from './clocks.ts'
export { DEFAULT_QUOTA_CEILING_PERCENT } from './headroom.ts'
export { duration, summarize, type DurationReport } from './summary.ts'
export { laterPasses } from './later-pass.ts'
export { projectStatus, type ProjectStatus } from './project-status.ts'
export { itemsQuery, type ItemsQuery } from './items-query.ts'
export { migrateStatus, MIGRATED, type MigratedItem } from './items-migrate.ts'
export { classify, isChangeFailure, flaky, failureClass, type ClassifiedFailure, type FailureCause } from './failures.ts'
export { parseItemLines, parseStatus } from './status-parse.ts'
export { parseWorkflow, directTask, resolve } from './workflow.ts'
export { holdDecision } from './hold.ts'
export {
  askVerifier,
  settleVerdict,
  putVerdict,
  verifierRerunReason,
  checkSelected,
  disjointChecks,
  isSetup,
  withSetup,
  type CheckEvent,
} from './verification.ts'
export { addConversation } from './conversation.ts'
export { gatedFiles, gatesOf } from './gates.ts'
export {
  CHECKS_FILE,
  CHECKS_FILE_KEYS,
  CHECK_KEYS,
  CHECK_EVENTS,
  REPO_CHECKS,
  REPO_CHECKS_V2,
  REPO_CHECKS_RELEASE,
  checkSchema,
  checksFileSchema,
  parseChecksFile,
  type CheckSpec,
  type ParsedChecksFile,
} from './checks-file.ts'
export { readStatus } from './gate.ts'
export { factsOf, type WorkFacts, type WorkUsage, type ItemRef } from './facts.ts'
export { itemLines, itemStates, type ItemState, readyCount, countedFailedWorks, workStatus, whoHas } from './status.ts'
export { rangeReport } from './measures.ts'
export { releasesBy, releaseViolationPaths } from './releases.ts'
export { lateChecks } from './late-checks.ts'
export type { ConfirmationInput, DefectInput, DefectWithdrawal, EscapedDefect, Intent, OperatorRecords, RecordKind, StoredDefect } from './operator-records.ts'
export { handMerges } from './hand-merges.ts'
export { activeCoreLines } from './core-lines.ts'
export { roomOf } from './headroom.ts'
export { z } from 'zod'
export { CLASSIFICATIONS, contentIdSchema, describeIssues } from '@system/artifacts/contract'
export type { Capabilities, WorkService }

declare module '@deepseek-ai/cordis' {
  interface Context {
    work: WorkService
    capabilities: Capabilities
  }
}
