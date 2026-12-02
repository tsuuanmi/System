/**
 * The class of a failure for the Recurring Failure Rate (GLOSSARY: Recurring failure), from the failure's fields and never from
 * test names or reason text: a failure of the change is its check and first failing test (`failure.check`, `failure.test`, written
 * by the Verifier, see failure.ts); an Outside failure is its cause, except a flaky check failure, which keeps its check and test
 * too (`flaky:<check>:<test>`); a failure without fields, or whose cause System cannot place, is `unknown`.
 */
import type { Failure } from './summary.ts'

/** The class of one failure (not a touch): the cause when Outside (`flaky` adds its check and test), `unknown`, else the check and first failing test, else the kind. */
export function failureClass(f: Pick<Failure, 'kind' | 'failure' | 'outside' | 'unknown'>): string {
  if (f.outside === 'flaky') return f.failure?.check === undefined ? 'flaky' : `flaky:${f.failure.check}:${f.failure.test ?? ''}`
  if (f.outside) return f.outside
  if (f.unknown) return 'unknown'
  return f.failure?.check === undefined ? `change-${f.kind}` : `change:${f.failure.check}:${f.failure.test ?? ''}`
}
