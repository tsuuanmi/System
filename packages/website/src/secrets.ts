/** A website Account's secrets: the whole Cookie header, each cookie value and any other value given, longest first. */
export function cookieSecrets(cookie: string, ...others: string[]): string[] {
  const values = cookie.split(';').map(pair => pair.slice(pair.indexOf('=') + 1).trim()).filter(Boolean)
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
