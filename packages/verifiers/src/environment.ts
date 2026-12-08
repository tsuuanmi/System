/** The check environment a verdict of `code.required-checks` depends on besides its subject and criteria (reverify-1, ADR-0028). */
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { installDir } from '@system/work/contract'

/** The release the Host runs, as an install records it: the release directory `$SYSTEM_CODE` (else the install's `current`) links to; `none` for a checkout. */
export function runningRelease(env: Record<string, string | undefined> = process.env): string {
  try {
    return basename(realpathSync(env.SYSTEM_CODE ?? join(installDir(), 'current')))
  } catch {
    return 'none'
  }
}

/** A digest of the row's Config that shapes a check run (`checkEnv`, `checkWritable`), whether a Sandbox is mounted, and the release. The Sandbox's own settings are not visible here. */
export function checkEnvironment(config: {
  checkEnv?: Record<string, string> | undefined
  checkWritable?: string[] | undefined
  sandboxed: boolean
  release?: string
}): string {
  const sorted = (o: Record<string, string> = {}) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const text = JSON.stringify({
    env: sorted(config.checkEnv),
    writable: [...(config.checkWritable ?? [])].sort(),
    sandboxed: config.sandboxed,
    release: config.release ?? runningRelease(),
  })
  return `sha256:${createHash('sha256').update(text).digest('hex')}`
}
