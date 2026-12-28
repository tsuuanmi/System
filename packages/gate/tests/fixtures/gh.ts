/** The stand-in `gh` of the gate as a program, for the tests of other packages: its state is the file `GH_STATE`. */
import { readFileSync } from 'node:fs'
import { gh } from '../support/gh.ts'

const { out = '', err = '', status } = gh(process.argv.slice(2), () => readFileSync(0, 'utf8'), JSON.parse(readFileSync(process.env.GH_STATE!, 'utf8')))
process.stdout.write(out)
process.stderr.write(err)
process.exitCode = status
