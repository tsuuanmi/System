/** A website turn that failed for a reason the Worker can state, and the Account or service state it shows, if any. */
export class WebsiteError extends Error {
  unavailable?: 'signed-out' | 'quota' | 'overloaded'
  constructor(reason: string, unavailable?: 'signed-out' | 'quota' | 'overloaded') {
    super(reason)
    this.unavailable = unavailable
  }
}

/** A server fault (HTTP 5xx) says the service is overloaded or down, not that the Task or the Account is wrong. */
export const serverFault = (status: number): 'overloaded' | undefined => status >= 500 && status < 600 ? 'overloaded' : undefined
