/** The command with the stand-in gate beside it, and with the limits of a test. It notes each time it finds the lock taken. */
import { appendFileSync } from 'node:fs'
import { Server } from 'node:net'
import { LIMITS, merge } from '../../src/index.ts'

const listen = Server.prototype.listen
Server.prototype.listen = function (this: Server, ...args: unknown[]) {
  this.once('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') appendFileSync(`${process.env.CALLS}/waits`, `${process.pid}\n`)
  })
  return (listen as (...all: unknown[]) => Server).apply(this, args)
} as typeof listen

process.exitCode = await merge(process.argv.slice(2), { gate: `${import.meta.dirname}/gate.mjs`, limits: { ...LIMITS, ...JSON.parse(process.env.LIMITS!) } })
