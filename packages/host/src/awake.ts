/** Keeps a Mac from idle sleep while this process lives, with macOS's own `caffeinate`. Elsewhere it does nothing. */
import { spawn } from 'node:child_process'

export function keepAwake(): void {
  if (process.platform !== 'darwin') return
  let told = false
  const tell = (reason: string) => {
    if (!told) process.stderr.write(`host: a Mac may go to idle sleep while the Host serves: ${reason}\n`)
    told = true
  }
  try {
    // `-w` ends it with this process, however that ends. Detached, a Ctrl-C does not end it while the Host is still stopping.
    const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true })
    child.on('error', (error) => tell(`caffeinate did not start: ${error.message}`))
    child.on('exit', (code, signal) => tell(`caffeinate ended early, with ${signal ?? `status ${code}`}`))
    child.unref()
  } catch (error) {
    tell(`caffeinate did not start: ${(error as Error).message}`)
  }
}
