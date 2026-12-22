/** A website turn that failed for a reason the Worker can state, and why another Worker may take the step, if one may. */
export class WebsiteError extends Error {
  unavailable?: 'signed-out' | 'quota' | 'overloaded' | 'too-long'
  constructor(reason: string, unavailable?: 'signed-out' | 'quota' | 'overloaded' | 'too-long') {
    super(reason)
    this.unavailable = unavailable
  }
}

/** A server fault (HTTP 5xx) says the service is overloaded or down, not that the Task or the Account is wrong. */
export const serverFault = (status: number): 'overloaded' | undefined => status >= 500 && status < 600 ? 'overloaded' : undefined
