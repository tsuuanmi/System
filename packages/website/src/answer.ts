/** Which answers of a website are no report: a short text without a quotation, an address or the two lines a synthesis is asked for. */
import type { WorkerRequest } from '@system/work'

/** The texts seen that were no report had at most 212 characters; the shortest report without a quotation or an address had 1798. */
const NO_REPORT_LIMIT = 300

/** Whether a text is longer than any that has the form of no report. */
export const isLong = (text: string): boolean => text.trim().length > NO_REPORT_LIMIT

/** Whether a text has both lines a synthesis is asked for, `Decision: cannot tell` and `Evidence: 0 of 3 found`: a short one is an answer too. */
const hasDecision = (text: string): boolean =>
  /^Decision: (?:change needed|no change needed|cannot tell)\.?\s*$/m.test(text) && /^Evidence: \d+ of \d+ found\b/m.test(text)

/** Whether a text has the form of no report: short, without a quotation line, an address or the lines of a synthesis. */
export const isNoReport = (text: string): boolean =>
  !isLong(text) && !hasQuotation(text) && !/https?:\/\//i.test(text) && !hasDecision(text)

/** Whether a text has a quotation line: where a report is asked for, a later text without one does not replace it. */
export const hasQuotation = (text: string): boolean => /^\s*>/m.test(text)

/**
 * Whether a step asks for a report, so a short answer is none: it asks for quotations with their `Source:` addresses
 * and reads no earlier text, or it is told to keep passages by their labels, as the synthesis of a research is.
 * Any other step that reads earlier texts writes from those, and may answer in a line.
 */
export const asksReport = ({ inputs, stepInstructions = '' }: WorkerRequest): boolean =>
  inputs?.length ? /\bby its label\b/.test(stepInstructions) : /\bSource:/.test(stepInstructions)

/** The text blocks of an answer as one text, with an empty line between two that have a block of another kind, `undefined`, between them. */
export function joinTexts(blocks: Iterable<string | undefined>): string {
  let text = ''
  let apart = false
  for (const block of blocks) {
    if (block) text += (apart && text ? '\n\n' : '') + block
    if (block !== '') apart = block === undefined
  }
  return text
}

/** A text on one line, for a reason. */
export const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ')
