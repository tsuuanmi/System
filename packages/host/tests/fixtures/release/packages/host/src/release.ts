import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export function launcherText(home: string, node: string): string {
  const version = readFileSync(resolve(import.meta.dirname, '../../../version'), 'utf8')
  return `#!/bin/sh
# Fixture release ${version}
export SYSTEM_HOME=${quote(home)}
node=${quote(node)}
case "\${1-}" in
  release-cli) shift; exec ${quote(node)} "$SYSTEM_HOME/current/packages/cli/bin/system.ts" "$@" ;;
  unit) exec ${quote(node)} "$SYSTEM_HOME/current/packages/host/bin/host.ts" unit ;;
  host) exec ${quote(node)} "$SYSTEM_HOME/current/packages/cli/bin/system.ts" "$@" ;;
esac
`
}
