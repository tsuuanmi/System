// Compatibility shim (N-1): a Work's verifier pins the checks file from the base, which still runs
// `node packages/work/bin/check-status.ts STATUS.md` (the old `statusmd` check) against the change. Item i-30 removes this file.
// It ignores its argument (STATUS.md is no longer checked) and runs the Item check.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check-items.ts', import.meta.url))], { stdio: 'inherit' })
process.exitCode = result.status ?? 1
