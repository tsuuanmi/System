#!/usr/bin/env node
/**
 * The program that answers `model_ask` on a machine without a Host: `gateway.ts <settings file>`. It listens on the one
 * address of the settings. Settings that do not fit end it with exit code 2, before it listens.
 */
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createGateway, settingsOf, type Settings } from '../src/gateway.ts'

function end(code: number, why: string): never {
  process.stderr.write(`gateway: ${why}\n`)
  process.exit(code)
}

function readSettings(file: string): Settings {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    end(2, 'the file cannot be read')
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // The parser's own reason repeats a part of the file.
    end(2, 'the file is not JSON')
  }
  try {
    return settingsOf(raw)
  } catch (error) {
    end(2, (error as Error).message)
  }
}

const [file, ...more] = process.argv.slice(2)
if (file === undefined || more.length > 0) end(2, 'usage: node packages/mcp/bin/gateway.ts <settings file>')
const settings = readSettings(file)
const server = createGateway(settings)
// Whatever reads the lines can go away: the questions are answered all the same.
process.stdout.on('error', () => {})
server.on('error', (error: NodeJS.ErrnoException) => end(1, `it cannot listen: ${error.code}`))
server.listen(settings.listen.port, settings.listen.address, () => process.stderr.write(`gateway: listens on port ${(server.address() as AddressInfo).port}\n`))
