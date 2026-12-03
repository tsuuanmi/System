import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { describeIssues } from '../src/issues.ts'

const schema = z.object({ name: z.string(), nested: z.object({ n: z.number() }) })

test('describeIssues joins the path with dots and the issues with "; "', () => {
  const parsed = schema.safeParse({ name: 1, nested: { n: 'x' } })
  assert.equal(parsed.success, false)
  if (parsed.success) return
  const text = describeIssues(parsed.error)
  assert.equal(text.split('; ').length, 2)
  assert.match(text, /^name: .*; nested\.n: /)
})

test('an issue with an empty path reads as the root, which a caller may name', () => {
  const parsed = z.string().safeParse(1)
  assert.equal(parsed.success, false)
  if (parsed.success) return
  assert.match(describeIssues(parsed.error), /^\(root\): /)
  assert.match(describeIssues(parsed.error, 'params'), /^params: /)
})
