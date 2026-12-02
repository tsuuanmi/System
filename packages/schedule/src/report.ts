/** The words a Pass says about itself: the report Artifact's Markdown and the notifier's one line. */
import { basename } from 'node:path'
import type { ItemCarryResult } from './carry.ts'
import { heldLine, type HeldWork } from './held.ts'

export const singleLine = (text: string): string => text.replace(/[\r\n]+/g, ' ').trim()

const formatShare = (share: number | null | undefined): string =>
  share === null || share === undefined ? 'unknown' : `${Math.round(share * 100)}%`

const formatCost = (cost: number | null): string => (cost === null ? 'unknown' : `$${cost.toFixed(2)}`)

export function formatPassReport(date: string, repositories: string[], results: ItemCarryResult[], errors: string[], held: HeldWork[] = []): string {
  const taken = results.filter((r) => r.outcome !== 'skipped')
  const skipped = results.filter((r) => r.outcome === 'skipped')
  const lines: string[] = [
    `# Pass report (${date})`,
    '',
    `Repositories: ${repositories.join(', ')}`,
    '',
    '## Items',
    '',
  ]
  if (taken.length === 0) {
    lines.push('None.')
  } else {
    lines.push(
      '| Item | Repository | Works | Outcome | Account | Tokens | Cache-read share | Cost |',
      '|---|---|---|---|---|---|---|---|',
    )
    for (const r of taken) {
      const works = r.works.join(', ') || '-'
      lines.push(`| ${r.item} | ${r.repository ?? '-'} | ${works} | ${r.outcome} | ${r.account ?? 'unknown'} | ${r.tokens} | ${formatShare(r.cacheReadShare)} | ${formatCost(r.cost)} |`)
    }
  }
  lines.push('', '## Items skipped', '')
  if (skipped.length === 0) {
    lines.push('None.')
  } else {
    for (const r of skipped) {
      const where = r.repository ? ` (${r.repository})` : ''
      lines.push(`- ${r.item}${where}: ${r.reason ?? 'skipped'}${r.works.length ? `; Works ${r.works.join(', ')}` : ''}`)
    }
  }
  if (held.length > 0) {
    lines.push('', '## Held Works', '')
    for (const w of held) lines.push(`- ${heldLine(w)}`)
  }
  if (errors.length > 0) {
    lines.push('', '## Errors', '')
    for (const error of errors) {
      lines.push(`- ${error}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

export function formatNotifyLine(
  date: string,
  repositories: string[],
  results: ItemCarryResult[],
  reportId: string | undefined,
  cause: string | undefined,
): string {
  let merged = 0
  let held = 0
  let failed = 0
  let skipped = 0
  for (const r of results) {
    if (r.outcome === 'merged') merged += 1
    else if (r.outcome === 'held') held += 1
    else if (r.outcome === 'skipped') skipped += 1
    else failed += 1
  }
  const repoNames = repositories.map((r) => basename(r) || r).join(',')
  const base = `${date} ${repoNames}: merged ${merged}, held ${held}, failed ${failed}, skipped ${skipped}, report ${reportId ?? 'none'}`
  return cause ? `${base}, cause: ${singleLine(cause)}` : base
}
