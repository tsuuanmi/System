/** `account.list`: which login each Account holds, asked of its website now, and what to warn the operator of. Nothing is stored. */
import type { Result } from '@system/api'
import type { Worker } from './ports.ts'

type AccountView = Result<'account.list'>['accounts'][number]

/** Two emails name one login. A website may mask its own (`ab****yz@…`): a run of `*` stands for any characters before the `@`. */
export function sameEmail(a: string, b: string): boolean {
  const [one, other] = [a.toLowerCase(), b.toLowerCase()]
  const matches = (mask: string, email: string) =>
    new RegExp(
      `^${mask
        .split(/\*+/)
        .map((part) => part.replace(/[^a-z0-9]/g, '\\$&'))
        .join('[^@]*')}$`,
    ).test(email)
  return one === other || (one.includes('*') && matches(one, other)) || (other.includes('*') && matches(other, one))
}

/** Lists the Workers that spend an Account with an email of its own; a login that cannot be asked, or does not answer, is `unknown`. */
export async function listAccounts(workers: readonly Worker[], signal: AbortSignal): Promise<AccountView[]> {
  const accounts = await Promise.all(
    workers.flatMap(({ ref, login, account }) => {
      if (account === undefined) return []
      return [
        (async () => {
          const said = (await account.ask?.(signal).catch(() => undefined)) ?? {}
          return {
            ref,
            login: login ?? ref,
            provider: ref.split('/')[0]!,
            state: said.signedOut ? ('signed-out' as const) : said.email === undefined ? ('unknown' as const) : ('signed-in' as const),
            declared: account.email,
            reported: said.email,
            // The login it spends: what the website says, unless that is masked and the declared email is the whole of it.
            email: said.email !== undefined && !(account.email !== undefined && sameEmail(said.email, account.email)) ? said.email : account.email,
          }
        })(),
      ]
    }),
  )
  return accounts.map((account) => {
    const others = accounts.filter((other) => other !== account && other.provider === account.provider)
    const same = others.filter(
      (other) => other.login === account.login || (other.email !== undefined && account.email !== undefined && sameEmail(other.email, account.email)),
    )
    const taken = [...new Set(others.flatMap((other) => other.email ?? []))]
    const warnings: string[] = []
    if (same.length > 0) warnings.push(`the same login as ${same.map((other) => other.ref).join(', ')}: ${same.length === 1 ? 'both' : 'all'} spend one quota`)
    if (account.state === 'signed-out')
      warnings.push(
        account.declared !== undefined
          ? `signed out: sign in again as ${account.declared}`
          : `signed out, and no email is declared: sign in with an email no other ${account.provider} Account uses${taken.length > 0 ? ` (${taken.join(', ')})` : ''}`,
      )
    if (account.declared !== undefined && account.reported !== undefined && !sameEmail(account.declared, account.reported))
      warnings.push(`signed in as ${account.reported}, declared as ${account.declared}: sign in as ${account.declared}, or correct the declared email`)
    return {
      ref: account.ref,
      provider: account.provider,
      state: account.state,
      ...(account.declared === undefined ? {} : { email: account.declared }),
      ...(account.reported === undefined ? {} : { reportedEmail: account.reported }),
      warnings,
    }
  })
}
