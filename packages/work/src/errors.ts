/** A refusal or failure the operator should read: admission, run, cancel, retry, decide. */
export class WorkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkError'
  }
}

/** A refused Item line that breaks the Anchor rule (ADR-0029 decision 3); the Host answers it with its own code, so a Pass tells it from a failure without reading the text. */
export class AnchorError extends WorkError {
  readonly problems: string[]
  constructor(item: string, problems: string[]) {
    super(`Item ${item} needs Anchors: ${problems.join('; ')}`)
    this.name = 'AnchorError'
    this.problems = problems
  }
}

/** A refused Item ID that a merged Work already finished (itemid-1); the Host answers it with its own code, so a Pass skips the Item without reading the text. */
export class ItemFinishedError extends WorkError {
  readonly item: string
  readonly work: string
  constructor(item: string, work: string) {
    super(`Item ${item} already finished in Work ${work} (merged); to follow it up on purpose, give force`)
    this.name = 'ItemFinishedError'
    this.item = item
    this.work = work
  }
}
