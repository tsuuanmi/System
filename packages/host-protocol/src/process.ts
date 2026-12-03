/**
 * N-1 compatibility: the updater of the previous release probes a release by loading `packages/host-protocol/lib/process.js` for
 * `socketPath`. The paths live in `./socket.ts` now and the server side in `@system/host-server`; remove this file in the
 * release after the one that moved them (the release that lays this file is the last the previous updater probes).
 */
export { operatorSocketPath, socketPath } from './socket.ts'
