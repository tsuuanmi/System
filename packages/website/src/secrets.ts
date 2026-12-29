/**
 * A shorter value is a setting (`1`, `true`, a width), not a credential, and replacing it would corrupt the answer.
 * The Host applies the same bound to what `secrets()` returns (packages/work/src/publish.ts).
 */
const SHORTEST_SECRET = 20

/** A website Account's secrets: the whole Cookie header, each cookie value of 20 characters or more, one in double quotes also without them, and any other value given, longest first. */
export function cookieSecrets(cookie: string, ...others: string[]): string[] {
  const values = cookie
    .split(';')
    .map((pair) => pair.slice(pair.indexOf('=') + 1).trim())
    .flatMap((value) => [value, value.replace(/^"(.*)"$/, '$1')])
    .filter((value) => value.length >= SHORTEST_SECRET)
  const all = [cookie, ...values, ...others.filter(Boolean)]
  return [...new Set(all)].sort((a, b) => b.length - a.length)
}

// A website's stream carries credential-like values: ChatGPT's `resume_conversation_token` event has a `token`,
// Gemini's frames a `resumeToken`. The value of a `token`, `…_token` or `…Token` field, 20 characters or more,
// whatever letters, digits and underscores come before, is found in each recorded string itself, so the scan is linear and covers every way a turn ends.
const STREAM_TOKEN = new RegExp(`\\\\?"(?:token|\\w*(?:_token|Token))\\\\?"\\s*:\\s*\\\\?"([^"\\\\]{${SHORTEST_SECRET},})`, 'g')

/** `value` with each secret, and each stream token it carries, written as `[redacted]`. */
export function redact(value: string, secrets: string[]): string {
  const tokens = [...value.matchAll(STREAM_TOKEN)].map((match) => match[1]!)
  return [...new Set([...secrets, ...tokens])]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .reduce((clean, secret) => clean.split(secret).join('[redacted]'), value)
}

/** `Worker.secrets`: never throws; an unreadable or missing credential gives no secrets. */
export async function accountSecrets(read: () => Promise<string | undefined>): Promise<string[]> {
  try {
    const cookie = await read()
    return cookie ? cookieSecrets(cookie) : []
  } catch {
    return []
  }
}
