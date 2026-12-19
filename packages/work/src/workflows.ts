/**
 * The Workflows distributed with the Host. A Workflow is data: a Work pins the definition it was admitted with, so a
 * change here reaches only Works admitted afterwards.
 */
import type { Workflow } from './record.ts'

/** A change to a repository: one Worker makes it, test first, and the repository's Check runs on the exact result. */
const develop: Workflow = {
  id: 'develop',
  version: 1,
  steps: [
    { id: 'implement', kind: 'worker', capability: 'develop.implement' },
    { id: 'check', kind: 'check' },
  ],
}

export const workflows: Readonly<Record<string, Workflow>> = { develop }
