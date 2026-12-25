#!/usr/bin/env node
/** One run of the command, for a timer. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { run } from '../src/index.ts'

process.exitCode = await run()
