/**
 * The systemd user unit that keeps a Host serving: `host unit` prints it for the checkout and the Node it runs from.
 * The operator installs it; nothing here writes outside stdout.
 */
import { dirname } from 'node:path'

/** One word of a unit line: quoted, with the characters systemd reads specially made literal. */
const word = (text: string, exec = false) => `"${text.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%').replace(/\$/g, exec ? '$$$$' : '$')}"`

export interface UnitInput {
  /** The Node that runs the Host, as an absolute path. */
  node: string
  /** The Host launcher, as an absolute path. */
  launcher: string
  /** The `PATH` of the shell that asked: what a Worker's commands and the Check will find. */
  path: string
  /** `SYSTEM_HOME` when it is set; the default Host home needs no line. */
  home?: string
}

export function unitText({ node, launcher, path, home }: UnitInput): string {
  // Node's own directory first: the Host, its Workers and the Check then use one Node, corepack and pnpm.
  const dirs = [...new Set([dirname(node), ...path.split(':')].filter((dir) => dir !== ''))]
  return `[Unit]
Description=System Host
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
ExecStart=${word(node, true)} ${word(launcher, true)} serve
Environment=${word(`PATH=${dirs.join(':')}`)}
${home === undefined ? '' : `Environment=${word(`SYSTEM_HOME=${home}`)}\n`}Restart=on-failure
RestartSec=5
RestartPreventExitStatus=2 3
TimeoutStopSec=30

[Install]
WantedBy=default.target
`
}
