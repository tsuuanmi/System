/** The notifier: one line to `SYSTEM_SCHEDULE_NOTIFY_URL` and `SYSTEM_SCHEDULE_NOTIFY_COMMAND`, each failing on stderr only. */
import { execFile } from 'node:child_process'
import { CLOCKS } from '@system/work/contract'
import type { ItemsIo } from './io.ts'

export async function notifyPass(line: string, io: ItemsIo): Promise<void> {
  const url = process.env.SYSTEM_SCHEDULE_NOTIFY_URL
  if (url) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: line,
        signal: AbortSignal.timeout(CLOCKS.notifyBackstopMs),
      })
      if (!response.ok) {
        io.err(`notifier URL failed: HTTP ${response.status} ${response.statusText}\n`)
      }
    } catch (error) {
      io.err(`notifier URL failed: ${(error as Error).message}\n`)
    }
  }
  const command = process.env.SYSTEM_SCHEDULE_NOTIFY_COMMAND
  if (command) {
    await new Promise<void>((done) => {
      execFile('sh', ['-c', command, '--', line], { timeout: CLOCKS.notifyBackstopMs }, (error, _stdout, stderr) => {
        if (error) {
          const detail = stderr?.trim() || error.message
          io.err(`notifier command failed: ${detail}\n`)
        }
        done()
      })
    })
  }
}
