#!/usr/bin/env node
/**
 * Reads or merges one pull request: one JSON line on standard input, one on standard output. It takes nothing of a request
 * from its arguments or from `SSH_ORIGINAL_COMMAND`, so an SSH key can be bound to it with a forced command.
 */
import { approve } from '../src/approve.ts'

process.exitCode = await approve(process.argv.slice(2), process.stdin)
