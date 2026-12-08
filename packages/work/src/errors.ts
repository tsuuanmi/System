/** A refusal or failure the operator should read: admission, run, cancel, retry, decide. */
export class WorkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkError'
  }
}

/** A refused Item line that breaks the Anchor rule (ADR-0029 decision 3); the Host answers it with its own code, so a Pass tells it from a failure without reading the text. */
export class AnchorError extends WorkError {
  constructor(message: string) {
    super(message)
    this.name = 'AnchorError'
  }
}
