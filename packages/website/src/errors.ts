import type { WorkerResult } from '@system/work'

/** A website turn that failed for a reason the Worker can state, and why another Worker may take the step, if one may. */
export class WebsiteError extends Error {
  unavailable?: 'signed-out' | 'quota' | 'overloaded' | 'too-long'
  /** The Quota reading the website's refusal gave. */
  quota?: NonNullable<WorkerResult['quota']>
  constructor(reason: string, unavailable?: 'signed-out' | 'quota' | 'overloaded' | 'too-long', quota?: WorkerResult['quota']) {
    super(reason)
    this.unavailable = unavailable
    this.quota = quota
  }
}

/**
 * The turn gave no answer, and nothing says the Account is at fault or the request is wrong: a broken or unfinished
 * stream, an error the website reports, or a turn without text. Another Worker may take the step.
 */
export const noAnswer = (reason: string): WebsiteError => new WebsiteError(reason, 'overloaded')

/** A server fault (HTTP 5xx) says the service is overloaded or down, not that the Task or the Account is wrong. */
export const serverFault = (status: number): 'overloaded' | undefined => status >= 500 && status < 600 ? 'overloaded' : undefined
