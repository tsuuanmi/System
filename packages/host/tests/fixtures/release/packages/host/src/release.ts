import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

export function launcherText(home: string, node: string): string {
  const version = readFileSync(resolve(import.meta.dirname, '../../../version'), 'utf8')
  return `#!/bin/sh
# Fixture release ${version}
export SYSTEM_HOME=${quote(home)}
PATH=${quote(dirname(node))}:"$PATH"; export PATH
node=${quote(node)}
current="$SYSTEM_HOME/current"
case "\${1-}" in
  mcp) shift; exec "$node" "$current/packages/mcp/bin/mcp.ts" "$@" ;;
  schedule|release-schedule) shift; exec "$node" "$current/packages/schedule/bin/schedule.ts" "$@" ;;
  update|unit) exec "$node" "$current/packages/host/bin/host.ts" "$@" ;;
  *) exec "$node" "$current/packages/cli/bin/system.ts" "$@" ;;
esac
`
}
