/**
 * Where the Host's systemd user unit stands, for a follower that finds the Host away (Item i-47).
 * Read from `systemctl --user show` properties only: no text of systemctl or of a journal is matched.
 */
import { execFile } from 'node:child_process'
import type { Away } from '@system/host-protocol/client'

/** The one unit name, as in `packages/install/bin/update.mjs`. */
const UNIT = 'system'

/** The value of `name=` in `systemctl show` output, or undefined. */
function property(output: string, name: string): string | undefined {
  for (const line of output.split('\n')) if (line.startsWith(`${name}=`)) return line.slice(name.length + 1)
}

/** The words of an `Environment=` value: space separated, a word with a space in double quotes. */
function words(value: string): string[] {
  return [...value.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((match) => (match[1] ?? match[2]!).replace(/\\(.)/g, '$1'))
}

/** `coming` for a unit of this home that is or will be running, `gone` when it is stopped or failed, else `unknown`. */
export function awayOf(output: string, home: string): Away {
  if (property(output, 'LoadState') !== 'loaded') return 'unknown'
  const unitHome = words(property(output, 'Environment') ?? '')
    .find((word) => word.startsWith('DSH_HOME='))
    ?.slice('DSH_HOME='.length)
  if (unitHome !== home) return 'unknown'
  switch (property(output, 'ActiveState')) {
    case 'active':
    case 'activating':
    case 'deactivating':
    case 'reloading':
      return 'coming'
    case 'inactive':
    case 'failed':
      return 'gone'
    default:
      return 'unknown'
  }
}

/** Asks systemd about the unit; no `systemctl`, or any failure, is `unknown`. */
export function hostAway(home: string): Promise<Away> {
  return new Promise((resolve) => {
    execFile(
      'systemctl',
      ['--user', 'show', UNIT, '--property=LoadState', '--property=ActiveState', '--property=Environment'],
      { encoding: 'utf8' },
      (error, stdout) => resolve(error ? 'unknown' : awayOf(stdout, home)),
    )
  })
}
