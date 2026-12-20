import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export function launcherText(home: string, node: string): string {
  const version = readFileSync(resolve(import.meta.dirname, '../../../version'), 'utf8')
  return `#!/bin/sh
# Fixture release ${version}
export SYSTEM_HOME=${quote(home)}
case "\${1-}" in
  release-schedule) shift; exec ${quote(node)} "$SYSTEM_HOME/current/packages/schedule/bin/schedule.ts" "$@" ;;
esac
`
}
