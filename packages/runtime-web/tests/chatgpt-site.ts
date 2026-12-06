/** The shipped ChatGPT Site, for the tests that run its map against the fake page. */
import { shippedSite } from '../src/sites.ts'

export const CHATGPT = shippedSite('chatgpt')
export const MAP = CHATGPT.map
