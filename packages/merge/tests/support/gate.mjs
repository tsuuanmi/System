/** Stands in for the gate: a process as the real one is, whose answer the test's own process gives through the stand-in `gh`. What only a process shows is a module that the test puts beside the calls. JavaScript, which starts sooner. */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const more = `${process.env.CALLS}/gate.mjs`
if (existsSync(more)) await import(more)
process.exitCode = spawnSync('gh', ['gate', process.argv[2]], { stdio: 'inherit' }).status ?? 1
