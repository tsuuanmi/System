/** A failure of the Runtime's own; `code` is the error code its response carries (ask.ts), when it has one of its own. */
export class Failure extends Error {
  readonly code?: string
  constructor(message: string, code?: string) {
    super(message)
    if (code) this.code = code
  }
}
