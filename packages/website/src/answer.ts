/** Which answers of a website are no report: a short text without a quotation or an address, whatever it says. */
import type { WorkerRequest } from '@system/work'

/** The texts seen that were no report had at most 212 characters; the shortest report without a quotation or an address had 1798. */
const NO_REPORT_LIMIT = 300

/** Whether a text has the form of no report: short, without a quotation line or an address. */
export const isNoReport = (text: string): boolean =>
  text.trim().length <= NO_REPORT_LIMIT && !/^\s*>|https?:\/\//im.test(text)

/** Whether a step asks for quotations with their `Source:` addresses. One that reads earlier texts writes from those, and may answer in a line. */
export const asksQuotations = (request: WorkerRequest): boolean =>
  !request.inputs?.length && /\bSource:/.test(request.stepInstructions ?? '')

/** A text on one line, for a reason. */
export const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ')
