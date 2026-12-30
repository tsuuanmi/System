/**
 * The ranks that keep a list in order: texts that sort as the items stand, with room for another between any two, so that
 * a new place of one item writes that item alone. A rank is a fraction in base 36, its first digit after the point.
 */
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
const BASE = DIGITS.length
/** At an end of the list a rank goes on by one in this many digits, so that a list that only grows keeps short ranks. */
const STEP = 6
const short = (rank: string) => rank.replace(/0+$/, '')
/** The rank one step from the first digits of this one. */
const beside = (rank: string, by: 1 | -1) => short((Number.parseInt(rank.slice(0, STEP).padEnd(STEP, '0'), BASE) + by).toString(BASE).padStart(STEP, '0'))

/** A rank after `above` and before `below`, either of which may be missing. */
export function between(above?: string, below?: string): string {
  if (above === undefined) return below === undefined ? DIGITS[BASE / 2]! : beside(below, -1) || middle('', below)
  return below === undefined ? beside(above, 1) : middle(above, below)
}

/** The shortest rank in the middle; `below` is missing for the end of the digits. */
function middle(above: string, below?: string): string {
  const [low, high] = [DIGITS.indexOf(above[0] ?? '0'), below === undefined ? BASE : DIGITS.indexOf(below[0]!)]
  if (low === high) return DIGITS[low] + middle(above.slice(1), below!.slice(1))
  if (high - low > 1) return DIGITS[Math.floor((low + high) / 2)]!
  return below !== undefined && below.length > 1 ? below[0]! : DIGITS[low] + middle(above.slice(1))
}
