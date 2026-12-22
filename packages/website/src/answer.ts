/** Which answers of a website are no answer: a short text that only says what the agent is about to do. */
import type { WorkerRequest } from '@system/work'

/** The announcements seen had 75 to 169 characters. */
const ANNOUNCEMENT_LIMIT = 300
/** Words of a report that found or could open nothing, in English and Vietnamese: an announcement is told by its form, and these keep an honest text of that form. */
const SAYS_NOTHING = /(?<!\p{L})(?:no|not|none|nothing|nowhere|never|neither|cannot|\p{L}+n['’]t|unable|failed|unavailable|unreachable|inaccessible|empty|blocked|denied|refused|không|chưa|chẳng)(?!\p{L})/iu

/** Whether a text has the form of an announcement: short, without a quotation line or an address, and not saying that something was not found or opened. */
export const onlyAnnounces = (text: string): boolean =>
  text.trim().length <= ANNOUNCEMENT_LIMIT && !/^\s*>|https?:\/\//im.test(text) && !SAYS_NOTHING.test(text.normalize('NFC'))

/** Whether a step asks for quotations with their `Source:` addresses. One that reads earlier texts writes from those, and may answer in a line. */
export const asksQuotations = (request: WorkerRequest): boolean =>
  !request.inputs?.length && /\bSource:/.test(request.stepInstructions ?? '')

/** A text on one line, for a reason. */
export const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ')
