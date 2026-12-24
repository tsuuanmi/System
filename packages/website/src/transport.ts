import { Agent } from 'undici'

/**
 * What every request to a website passes to `fetch`. Its answer may have more headers than Node's default takes, and
 * may be silent for longer than the five minutes after which undici ends a request, so both of those limits are off:
 * a request ends by its own signal, and each one must have one.
 */
export const transport = { dispatcher: new Agent({ maxHeaderSize: 128 * 1024, headersTimeout: 0, bodyTimeout: 0 }) }
