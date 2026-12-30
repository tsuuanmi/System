/** A website turn that failed for a reason the Worker can state, and why another Worker may take the step, if one may. */
export class WebsiteError extends Error {
  unavailable?: 'signed-out' | 'quota' | 'overloaded' | 'too-long'
  /** With `signed-out`: the website says that it blocked the account. */
  blocked?: boolean
  constructor(reason: string, unavailable?: 'signed-out' | 'quota' | 'overloaded' | 'too-long') {
    super(reason)
    this.unavailable = unavailable
  }
}

/**
 * The turn gave no answer, and nothing says the Account is at fault or the request is wrong: a broken or unfinished
 * stream, an error the website reports, or a turn without text. Another Worker may take the step.
 */
export const noAnswer = (reason: string): WebsiteError => new WebsiteError(reason, 'overloaded')

/** The website was not asked at all: a program or a machine that the question goes through is missing or does not answer. */
export class NotAsked extends WebsiteError {
  constructor(reason: string) {
    super(reason, 'overloaded')
  }
}

export const signedOut = (): WebsiteError => new WebsiteError('the Account is signed out; a person must sign in again', 'signed-out')
export const blockedAccount = (): WebsiteError =>
  Object.assign(new WebsiteError('the website says that it blocked the account', 'signed-out'), { blocked: true })
export const outOfQuota = (): WebsiteError => new WebsiteError('the Account has reached a website usage limit', 'quota')

/** Whether a website's error says the text is longer than it takes: another provider may take the step, no other Account of this one. */
export const saysTooLong = (message: string): boolean =>
  /length_exceeds|length_exceeded|input_exceeds|\b(?:text|content|message|input|prompt)\b[^.]{0,30}\b(?:is|was) too long/i.test(message)
export const tooLong = (): WebsiteError => new WebsiteError('the website says the text is too long', 'too-long')

/** What a status says of the Account, if anything: 401, 403 or a redirect that it is signed out, 429 that a limit is used up. */
const refusedAccount = (status: number): WebsiteError | undefined =>
  status === 401 || status === 403 || (status >= 300 && status < 400) ? signedOut() : status === 429 ? outOfQuota() : undefined

/** The error for a status that is no success. */
export const statusFault = (status: number): WebsiteError =>
  refusedAccount(status) ?? new WebsiteError(`the website returned HTTP ${status}`, serverFault(status))

/** Ends the response, which would otherwise stay open, and throws. */
export async function refuse(response: Response, error: WebsiteError): Promise<never> {
  await response.body?.cancel()
  throw error
}

/** A server fault (HTTP 5xx) or a request timeout (408) says the service is overloaded or down, not that the Task or the Account is wrong. */
const serverFault = (status: number): 'overloaded' | undefined => (status === 408 || (status >= 500 && status < 600) ? 'overloaded' : undefined)
