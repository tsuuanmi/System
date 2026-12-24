#!/usr/bin/env node
/** One answer about one pull request into `dev`, asked from a checkout of its repository. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { run } from '../src/index.ts'

process.exitCode = await run(process.argv.slice(2))
