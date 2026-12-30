/**
 * Whether what goes into the ledger fits it. A port's types do not hold at run time, and a record that does not fit its
 * schema stops the row at its next start, for every Work. A wrong figure is left out where it comes in, so that it costs no
 * Attempt; what the controller acts on or changes before the write is refused there, and all else at the write.
 */
import { quota, unavailable, usage, type Quota, type Usage } from '@system/api'
import { z } from 'zod'

/** One line that names each field: at most five, each cut short, as a port can get any number of them wrong, and one issue names every unknown key. */
const described = (issues: readonly z.core.$ZodIssue[]): string =>
  issues
    .slice(0, 5)
    .map(({ path, message }) => `${path.map(String).join('.') || 'the value'}: ${message}`.slice(0, 150))
    .join('; ')
    .replace(/\s+/g, ' ')

/** What does not fit of the value, or of the JSON form the store writes of it. */
function misfit(schema: z.ZodType, value: unknown): string | undefined {
  const { error } = schema.safeParse(value)
  const issues = (error ?? schema.safeParse(JSON.parse(JSON.stringify(value))).error)?.issues
  return issues && described(issues)
}

const text = z.string().optional()
/** The fields of a Worker's answer that rest its Account, or that the record holds in another form. */
const answered = z.object({
  unavailable: unavailable.optional(),
  blocked: z.boolean().optional(),
  timedOut: z.boolean().optional(),
  text,
  log: text,
  prompt: text,
})
/** The fields of a Check's result that the record holds in another form. */
const checked = z.object({ stdout: z.string(), stderr: z.string(), returnedStdout: text, returnedStderr: text, durationMs: z.number() })

function usable(schema: z.ZodType, returned: unknown): void {
  const { error } = schema.safeParse(returned)
  if (error) throw new Error(`what it returned does not fit: ${described(error.issues)}`)
}

/** Refuse a Check's result that would be recorded as something else than it says. */
export const usableCheck = (returned: unknown): void => usable(checked, returned)

/** What a Worker gave, refused when it cannot be acted on, and without a `quota` or `usage` that does not fit, each said on stderr. `source` names the Attempt or the Worker. */
export function fitFigures<T extends { quota?: Quota; usage?: Usage }>(given: T, source: string): T {
  usable(answered, given)
  let kept = given
  for (const [field, schema] of Object.entries({ quota, usage })) {
    const value = given[field as 'quota' | 'usage']
    const wrong = value === undefined ? undefined : misfit(z.object({ [field]: schema }), { [field]: value })
    if (wrong === undefined) continue
    process.stderr.write(`work: the ${field} of ${source} does not fit and is left out: ${wrong}\n`)
    kept = { ...kept, [field]: undefined }
  }
  return kept
}

/** Refuse to write what the store could not read again. */
export function mustFit(schema: z.ZodType, value: unknown): void {
  const wrong = misfit(schema, value)
  if (wrong !== undefined) throw new Error(`the ledger refuses what does not fit its schema: ${wrong}`)
}
