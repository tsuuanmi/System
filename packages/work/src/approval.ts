/** The human decision on held Work (ADR-0004 decision 3). */
import { WorkError } from './errors.ts'
import type { WorkRecord } from './record.ts'
import { drive, enter, leave } from './drive.ts'
import type { Core, Command, Approval } from './controller-types.ts'

/**
 * Record a human operator's decision on held Work; an approval runs it on.
 * Agent callers are refused (ADR-0004 decision 3).
 */
export async function decide(core: Core, workId: string, decision: Approval, command?: Command, started?: () => void): Promise<WorkRecord> {
  if (decision.caller.type !== 'human') throw new WorkError('only a human operator approves; an agent caller cannot decide')
  const release = await enter(core, workId, command)
  try {
    const denied = await core.lane(`approval:decide ${workId}`, async () => {
      const record = core.require(workId)
      const stepId = record.state.status === 'held' ? record.state.awaiting : undefined
      if (!stepId) throw new WorkError(`nothing awaits a decision on ${workId} (it is ${record.state.status})`)
      const decided = await core.append(record, { type: 'decided', caller: decision.caller, stepId, decision: decision.decision, reason: decision.reason })
      return decision.decision === 'denied'
        ? core.finish(decided, 'failed', `${stepId} denied by ${decision.caller.operatorId}: ${decision.reason}`, {
            ...(core.specOf(decided).steps.some((s) => s.id === stepId && 'accept' in s) ? { accept: stepId } : {}),
          })
        : undefined
    })
    started?.()
    return denied ?? (await drive(core, workId))
  } finally {
    leave(core, workId, release)
  }
}
