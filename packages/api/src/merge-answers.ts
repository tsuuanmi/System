/** The file of the Host home in which the merge program leaves the answers of its last run, and the Host finds them for `status`: its one form. */
import { z } from 'zod'

export const MERGE_ANSWERS = 'merge-answers.json'
/** The most KiB of it that are read. */
export const MERGE_ANSWERS_KIB = 256
/** The most answers that it holds, and the most characters of the words of each: with these it stays below that size. */
export const MERGE_ANSWERS_MOST = { answers: 100, why: 500 }

/** What the program did with a pull request, or without `--merge` would do. */
export const mergeAnswer = z.enum(['merge', 'merged', 'join', 'joined', 'start', 'started', 'wait', 'ask'])

export const mergeAnswers = z.object({
  /** When the run ended. */
  at: z.iso.datetime(),
  repository: z.string(),
  /** `head` is the commit that the answer was given for. */
  answers: z.array(z.object({ number: z.number().int().positive(), head: z.string().regex(/^[0-9a-f]{40}$/), answer: mergeAnswer, why: z.string() })),
})
export type MergeAnswers = z.output<typeof mergeAnswers>
