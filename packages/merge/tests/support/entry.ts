/** The command with the stand-in gate beside it, and with the limits of a test. */
import { LIMITS, merge } from '../../src/index.ts'

process.exitCode = await merge(process.argv.slice(2), { gate: `${import.meta.dirname}/gate.ts`, limits: { ...LIMITS, ...JSON.parse(process.env.LIMITS!) } })
