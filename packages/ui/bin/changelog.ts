#!/usr/bin/env node
/** Tells what each release brought and what comes next: a repository as its argument, one JSON line on standard output. */
import { changelog } from '../src/changelog.ts'

process.exitCode = await changelog(process.argv.slice(2))
