/**
 * The `verifiers` row. No Verifier exists yet, and the Development phase keeps the row disabled in the Profile. Enabling it
 * must not look like success, so it fails when it is applied.
 */
export const name = 'verifiers'

export function apply(): never {
  throw new Error('verifiers: no Verifier is implemented, so the row must stay disabled in the Profile (only `checks` runs a Check)')
}
