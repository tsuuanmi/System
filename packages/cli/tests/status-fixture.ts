import type { HostClient, Result } from '@system/host-protocol/client'
import { fakeHost as plainHost } from './fake-host.ts'

type StatusItems = Result<'status.items'>

/**
 * The structured `status.items` answer for the human lines a test writes for `status` (`[ ] id title - todo: nobody`, ...).
 * Only these test fixtures are read as text here; the code under test reads the structure.
 * A missing repository is never inferred from a note: a test answers `status.items` with `{ items: [], notes, missing: true }` itself.
 */
export function itemsOfLines(lines: string[]): StatusItems {
  const items: StatusItems['items'] = []
  const notes: string[] = []
  for (const line of lines) {
    if (line.startsWith('note: ')) {
      notes.push(line.slice(6))
      continue
    }
    const sep = line.indexOf(' - ')
    const head = line.slice(0, sep)
    const text = line.slice(sep + 3)
    const listed = head.startsWith('[')
    const id = (listed ? head.slice(4) : head).split(/\s+/, 1)[0]!
    const done = text.startsWith('done')
    const blocked = /^todo \((blocked[^)]*)\)$/.exec(text)?.[1]
    const claimed = /^doing: claimed by (\S+) since (\S+)/.exec(text)
    const doing = text.startsWith('doing: ')
    items.push({
      id,
      listed,
      title: '',
      line,
      state: done ? 'done' : doing ? 'doing' : 'todo',
      ...(blocked ? { blocked } : {}),
      ...(claimed ? { claimedBy: claimed[1]!, since: claimed[2]! } : doing ? { workId: /^doing: (\S+)/.exec(text)![1]! } : {}),
    })
  }
  return { items, notes }
}

/** `fakeHost`, answering `status.items` from the lines of the test's `status` row unless the test gives its own. */
export function fakeHost(answers: Parameters<typeof plainHost>[0] = {}, flows: Parameters<typeof plainHost>[1] = {}): HostClient {
  const status = answers.status
  return plainHost(
    status && !answers['status.items'] ? { ...answers, 'status.items': async (p) => itemsOfLines((await status(p)) as string[]) } : answers,
    flows,
  )
}
