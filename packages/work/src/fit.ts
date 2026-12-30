/**
 * Whether what goes into the ledger fits it. A port's types do not hold at run time, and a record that does not fit its
 * schema stops the row at its next start, for every Work. Only a wrong figure is left out where it comes in, so that it
 * costs no Attempt; all else is refused at the write.
 */
import { quota, usage, type Quota, type Usage } from '@system/api'
import { z } from 'zod'

/**
 * What does not fit of the value, or of the JSON form the store writes of it, in one line that names each field: at most
 * five, each cut short, as a port can get any number of them wrong, and one issue names every unknown key.
 */
function misfit(schema: z.ZodType, value: unknown): string | undefined {
  const { error } = schema.safeParse(value)
  const issues = (error ?? schema.safeParse(JSON.parse(JSON.stringify(value))).error)?.issues
  return issues
    ?.slice(0, 5)
    .map(({ path, message }) => `${path.map(String).join('.') || 'the value'}: ${message}`.slice(0, 150))
    .join('; ')
    .replace(/\s+/g, ' ')
}

/** What a Worker gave, without a `quota` or `usage` that does not fit, each said on stderr. `source` names the Attempt or the Worker. */
export function fitFigures<T extends { quota?: Quota; usage?: Usage }>(given: T, source: string): T {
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
