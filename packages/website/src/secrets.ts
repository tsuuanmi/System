/** A website Account's secrets: the whole Cookie header and each cookie value, longest first. */
export function cookieSecrets(cookie: string): string[] {
  const values = cookie.split(';').map(pair => pair.slice(pair.indexOf('=') + 1).trim()).filter(Boolean)
  const all = [cookie, ...values]
  return [...new Set(all)].sort((a, b) => b.length - a.length)
}
