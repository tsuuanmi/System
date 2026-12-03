/**
 * Where a home's Host listens: the paths the thin client (`@system/cli`, `system mcp`) and the updater of an install
 * reach it by. The server side that listens there is `serveHost` of `@system/host-server`.
 */
import { join } from 'node:path'

/** Where a home's Host listens. */
export const socketPath = (home: string): string => join(home, 'system', 'host.sock')

/** Where a home's Host listens for the operations of the Operator's Authority (ADR-0016 decision 4): a directory of its own, mode 0700, that no sandbox binds. */
export const operatorSocketPath = (home: string): string => join(home, 'system', 'operator', 'host.sock')
