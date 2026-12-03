/**
 * hard-4: every field of every System row's Config schema in `cordis.patch.yml`
 * carries a `.description()` so operators and inspection tools know what it is.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const fromBundle = createRequire(new URL('../package.json', import.meta.url))
const fromRoot = createRequire(new URL('../../../package.json', import.meta.url))
const fromWork = createRequire(fromRoot.resolve('@system/work/package.json'))
const { parse } = fromWork('yaml') as { parse(text: string): unknown }

interface Entry {
  id: string
  name: string
}

interface SchemaNode {
  type?: string
  meta?: { description?: unknown }
  dict?: Record<string, SchemaNode>
  inner?: SchemaNode
  list?: SchemaNode[]
}

function undocumentedFields(schema: SchemaNode, prefix = ''): string[] {
  const missing: string[] = []
  if (schema.type === 'object' && schema.dict) {
    for (const [key, field] of Object.entries(schema.dict)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (typeof field.meta?.description !== 'string' || field.meta.description.trim().length === 0) missing.push(path)
      missing.push(...undocumentedFields(field, path))
    }
    return missing
  }
  if ((schema.type === 'array' || schema.type === 'dict') && schema.inner) {
    return undocumentedFields(schema.inner, `${prefix}${schema.type === 'array' ? '[]' : '{}'}`)
  }
  if ((schema.type === 'union' || schema.type === 'intersect') && Array.isArray(schema.list)) {
    return schema.list.flatMap((branch) => undocumentedFields(branch, prefix))
  }
  if (schema.inner) return undocumentedFields(schema.inner, prefix)
  return missing
}

const bundle = parse(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')) as { insert: Entry[] }[]
const systemRows = bundle[0]!.insert.filter((entry) => entry.name.startsWith('@system/'))

test('every field of every System row Config schema in cordis.patch.yml has a description', async () => {
  assert.ok(systemRows.length > 0, 'expected at least one @system/* row in cordis.patch.yml')
  const missing: string[] = []
  for (const row of systemRows) {
    const mod = (await import(pathToFileURL(fromBundle.resolve(row.name)).href)) as { Config?: SchemaNode }
    assert.ok(mod.Config, `${row.id} (${row.name}) exports no Config schema`)
    for (const field of undocumentedFields(mod.Config)) missing.push(`${row.id} (${row.name}): ${field}`)
  }
  assert.deepEqual(missing, [], `Config fields without .description():\n${missing.join('\n')}`)
})
