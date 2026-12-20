/**
 * A shorter value is a setting (`1`, `true`, a width), not a credential, and replacing it would corrupt the answer.
 * The Host applies the same bound to what `secrets()` returns (packages/work/src/publish.ts).
 */
const SHORTEST_SECRET = 20

/** A website Account's secrets: the whole Cookie header, each cookie value of 20 characters or more and any other value given, longest first. */
export function cookieSecrets(cookie: string, ...others: string[]): string[] {
  const values = cookie.split(';').map(pair => pair.slice(pair.indexOf('=') + 1).trim()).filter(value => value.length >= SHORTEST_SECRET)
  const all = [cookie, ...values, ...others.filter(Boolean)]
  return [...new Set(all)].sort((a, b) => b.length - a.length)
}

/** `WorkerPort.secrets`: never throws; an unreadable or missing credential gives no secrets. */
export async function accountSecrets(read: () => Promise<string | undefined>): Promise<string[]> {
  try {
    const cookie = await read()
    return cookie ? cookieSecrets(cookie) : []
  } catch {
    return []
  }
}
