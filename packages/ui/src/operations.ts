/**
 * The limits of the products in use, for the dashboard: the files `<home>/projects/<project>/operations/<product>.yml`.
 * A program outside the Host measures and writes them; the page only reads. As with the files of learning, a file is
 * taken whole or left out whole, and why it is left out never repeats a word of it.
 */
import { isMap, refused } from '@system/research/files'
import { eachFile, isDay, isText, isTime, straight, type Unread } from '@system/research/learning'

const MOST_MEASURES = 50
const MOST_STOPS = 20
const MOST_KINDS = 20
const MOST_LISTS = 10
const MOST_ROWS = 20
const MOST_DAYS = 400

/** It has either `min` or `max`. A value of null is not known. */
export interface Measure {
  id: string
  title: string
  unit: string
  min?: number
  max?: number
  value: number | null
  how?: string
  why?: string
  history: [day: string, value: number | null][]
}
export interface Product {
  project: string
  product: string
  title: string
  updated: string
  /** When the next measurement is due, and when the latest one failed: a good one writes a file without `failed`. */
  next?: string
  failed?: string
  measures: Measure[]
  stops: { title: string; count: number }[]
  /** For each kind of work: all that its tasks cost, divided by what the first writing of the merged ones cost. */
  perWriting?: { title: string; value: number }[]
  /** Lists of its own, shown in the order and with the words of the file. */
  lists?: { title: string; rows: { title: string; value: string }[] }[]
}
export interface Operations extends Unread {
  products: Product[]
}

const isNumber = (value: unknown): value is number => Number.isFinite(value)
const isValue = (value: unknown): value is number | null => value === null || isNumber(value)
const isDays = (value: unknown): value is Measure['history'] =>
  Array.isArray(value) && value.length <= MOST_DAYS && value.every((one) => Array.isArray(one) && one.length === 2 && isDay(one[0]) && isValue(one[1]))
const isStops = (value: unknown): value is Product['stops'] =>
  Array.isArray(value) &&
  value.length <= MOST_STOPS &&
  value.every((one) => isMap(one) && isText(one.title) && isNumber(one.count) && one.count >= 0 && one.count % 1 === 0)
const isPerWriting = (value: unknown): value is NonNullable<Product['perWriting']> =>
  Array.isArray(value) && value.length <= MOST_KINDS && value.every((one) => isMap(one) && isText(one.title) && isNumber(one.value) && one.value >= 0)
const isRows = (value: unknown): value is NonNullable<Product['lists']>[number]['rows'] =>
  Array.isArray(value) && value.length <= MOST_ROWS && value.every((one) => isMap(one) && isText(one.title) && isText(one.value))
const isLists = (value: unknown): value is NonNullable<Product['lists']> =>
  Array.isArray(value) && value.length <= MOST_LISTS && value.every((one) => isMap(one) && isText(one.title) && isRows(one.rows))

function measureOf(value: unknown, nth: string): Measure {
  if (!isMap(value)) throw refused(`${nth} is no map`)
  const { id, title, unit, min, max, value: now, how, why, history = [] } = value
  if (typeof id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw refused(`id of ${nth} is not lower-case letters, digits and single hyphens`)
  if (!isText(title)) throw refused(`title of ${nth} is no text`)
  if (typeof unit !== 'string') throw refused(`unit of ${nth} is no text`)
  if ((min === undefined) === (max === undefined)) throw refused(`${nth} has not exactly one of min and max`)
  const limit = min === undefined ? max : min
  if (!isNumber(limit)) throw refused(`the limit of ${nth} is no number`)
  if (!isValue(now)) throw refused(`value of ${nth} is neither a number nor null`)
  if (how !== undefined && !isText(how)) throw refused(`how of ${nth} is no text`)
  if (why !== undefined && !isText(why)) throw refused(`why of ${nth} is no text`)
  if (!isDays(history)) throw refused(`history of ${nth} is no list of at most ${MOST_DAYS} days with a number or null`)
  return {
    id,
    title: straight(title),
    unit: straight(unit),
    ...(min === undefined ? { max: limit } : { min: limit }),
    value: now,
    ...(how && { how: straight(how) }),
    ...(why && { why: straight(why) }),
    history,
  }
}

function productOf(value: Record<string, unknown>, file: string): Omit<Product, 'project'> {
  const { product, title, updated, next, failed, measures, stops = [], perWriting, lists } = value
  if (typeof product !== 'string' || `${product}.yml` !== file) throw refused('product is not the name of the file')
  if (!isText(title)) throw refused('title is no text')
  if (!isTime(updated)) throw refused('updated is no time')
  if (next !== undefined && !isTime(next)) throw refused('next is no time')
  if (failed !== undefined && !isTime(failed)) throw refused('failed is no time')
  if (!Array.isArray(measures) || measures.length > MOST_MEASURES) throw refused(`measures is no list of at most ${MOST_MEASURES}`)
  const limits = measures.map((one, n) => measureOf(one, `measure ${n + 1}`))
  // The page tells the limits of a product apart by their IDs, and finds their tasks by them.
  if (new Set(limits.map(({ id }) => id)).size < limits.length) throw refused('an id of measures is there twice')
  if (!isStops(stops)) throw refused(`stops is no list of at most ${MOST_STOPS} titles with a whole number of 0 or more`)
  if (perWriting !== undefined && !isPerWriting(perWriting)) throw refused(`perWriting is no list of at most ${MOST_KINDS} titles with a number of 0 or more`)
  if (lists !== undefined && !isLists(lists))
    throw refused(`lists is no list of at most ${MOST_LISTS} titles, each with at most ${MOST_ROWS} rows of a title and a text`)
  return {
    product,
    title: straight(title),
    updated: updated as string,
    ...(next !== undefined && { next: next as string }),
    ...(failed !== undefined && { failed: failed as string }),
    measures: limits,
    stops: stops.map(({ title, count }) => ({ title: straight(title), count })),
    ...(perWriting && { perWriting: perWriting.map(({ title, value }) => ({ title: straight(title), value })) }),
    ...(lists && {
      lists: lists.map(({ title, rows }) => ({
        title: straight(title),
        rows: rows.map((row) => ({ title: straight(row.title), value: straight(row.value) })),
      })),
    }),
  }
}

/** The products of every Project of the Host home, and the files that cannot be used. */
export function readOperations(home: string): Operations {
  const products: Product[] = []
  return { products, ...eachFile(home, 'operations', (project, value, file) => products.push({ project, ...productOf(value, file) })) }
}
