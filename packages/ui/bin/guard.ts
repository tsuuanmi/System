/**
 * Runs the program of its arguments, and kills it when the input of this process ends. The row of the Host holds the
 * other end of that input, so it ends with the Host however the Host ends, a kill included, also while no page is left
 * to say anything.
 */
import { spawn } from 'node:child_process'

const [command, ...args] = process.argv.slice(2)
const child = spawn(command!, args, { stdio: ['ignore', 'inherit', 'inherit'] })
child.on('error', (error: NodeJS.ErrnoException) => {
  process.stderr.write(error.code === 'ENOENT' ? `there is no program ${command}\n` : `${error.message}\n`)
  process.exitCode = 127
  process.stdin.destroy()
})
child.on('exit', (code, signal) => {
  process.exitCode = code ?? 1
  if (signal) process.stderr.write(`ended by ${signal}\n`)
  process.stdin.destroy()
})
process.stdin.on('end', () => child.kill('SIGKILL')).resume()
