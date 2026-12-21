/** A website turn that failed for a reason the Worker can state, and the Account state it shows, if any. */
export class WebsiteError extends Error {
  unavailable?: 'signed-out' | 'quota'
  constructor(reason: string, unavailable?: 'signed-out' | 'quota') {
    super(reason)
    this.unavailable = unavailable
  }
}
