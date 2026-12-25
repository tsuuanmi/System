#!/usr/bin/env node
/** One pass over the open pull requests into `dev`, for a timer. The gate beside it in the same release decides. */
import { merge } from '../src/index.ts'

process.exitCode = await merge(process.argv.slice(2))
