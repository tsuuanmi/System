/** Stands in for the gate: a process as the real one is, whose answer the test's own process gives through the stand-in `gh`. JavaScript, which starts sooner. */
import { spawnSync } from 'node:child_process'

process.exitCode = spawnSync('gh', ['gate', process.argv[2]], { stdio: 'inherit' }).status ?? 1
