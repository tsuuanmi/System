/**
 * What keeps a Host serving, as `host unit` prints it for the checkout and the Node it runs from: a systemd user unit on
 * Linux, a launchd property list on macOS. The operator installs it; nothing here writes outside stdout.
 */
import { dirname, join } from 'node:path'

/** One word of a unit line: quoted, with the characters systemd reads specially made literal. */
const word = (text: string, exec = false) =>
  `"${text
    .replace(/[\\"]/g, '\\$&')
    .replace(/%/g, '%%')
    .replace(/\$/g, exec ? '$$$$' : '$')}"`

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

// Node's own directory first: the Host, its Workers and the Check then use one Node, corepack and pnpm.
export const searchPath = (node: string, path: string) => [...new Set([dirname(node), ...path.split(':')].filter((dir) => dir !== ''))].join(':')

/**
 * `KillMode=mixed`: a stop signals the Host alone, which ends its Attempts itself. A child that died at the same signal
 * would look like one that failed by itself. systemd kills what is left when the Host has ended or its time is over.
 *
 * `StartLimitIntervalSec=0`: with a limit, systemd leaves a Host that reached it stopped until a person starts it, also
 * when the cause has passed. `RestartSec` sets the pace instead: one pause for every crash, because systemd before 254
 * cannot lengthen it from one to the next. `systemctl restart` does not wait for it.
 */
export function unitText({ node, launcher, path, home }: UnitInput): string {
  return `[Unit]
Description=System Host
StartLimitIntervalSec=0

[Service]
ExecStart=${word(node, true)} ${word(launcher, true)} serve
Environment=${word(`PATH=${searchPath(node, path)}`)}
${home === undefined ? '' : `Environment=${word(`SYSTEM_HOME=${home}`)}\n`}Restart=on-failure
RestartSec=60
RestartPreventExitStatus=2 3
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=default.target
`
}

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const string = (text: string) => `<string>${xml(text)}</string>`

export interface PlistInput extends UnitInput {
  /** Who the Host runs as: a LaunchDaemon without `UserName` runs as root. */
  user: string
  /** The directory the output goes to, as an absolute path. */
  logs: string
}

/**
 * A LaunchDaemon, not a LaunchAgent: an agent starts only when the person logs in. `KeepAlive` starts the Host again
 * after any exit, which `host update` relies on.
 */
export function plistText({ node, launcher, path, home, user, logs }: PlistInput): string {
  const variables = [['PATH', searchPath(node, path)], ...(home === undefined ? [] : [['SYSTEM_HOME', home]])] as [string, string][]
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>system-host</string>
  <key>UserName</key>
  ${string(user)}
  <key>ProgramArguments</key>
  <array>
    ${string(node)}
    ${string(launcher)}
    <string>serve</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${variables.map(([name, value]) => `    <key>${name}</key>\n    ${string(value)}\n`).join('')}  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ExitTimeOut</key>
  <integer>30</integer>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  ${string(join(logs, 'host.out.log'))}
  <key>StandardErrorPath</key>
  ${string(join(logs, 'host.err.log'))}
</dict>
</plist>
`
}
