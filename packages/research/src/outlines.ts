/**
 * The first outlines of a direction that the operator approved: one Work proposes the outline of each Topic that lacks one, and perhaps of
 * a new one, a program checks the answer, and each outline becomes a file `topics/<topic>.yml`. What is remembered until then is
 * `state/.outlines-<direction>.json`. The words of the Task and the rules are those of a program outside the Host, but that one answer
 * gives both languages and no list of pages is asked for. No reason repeats a word of a file or of the answer.
 */
import { lstatSync, mkdirSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { below, Refused, refused, whyOf, ymls } from './files.ts'
import { blockOf, DATA, maskedBy, refusedBefore, type Mask } from './judge.ts'
import { directionOf, isPlain, isText, listOf, mapOf, mapsOf, needed, outlineOf } from './learning.ts'
import { yamlOf } from './outcomes.ts'
import { composed, MARK, maskOf, privateIn, wordsOf, type Names } from './private.ts'
import { dumped, english, eventLine, first, isVietnamese, line, said } from './question.ts'
import { append, bytesOf, writeState, writeWhole } from './records.ts'
import { refusalOf, WAY } from './report.ts'
import type { Row } from './results.ts'
import type { Host } from './rounds.ts'
import { think, timeOf, trying, type Trying } from './think.ts'
import { changing, nameOf, waitsFor } from './words.ts'

/** The most Topics of a direction that a program thought of: the operator says something of them before there are more. */
const NEW = 2
/** What a Task holds of the Topics: how many Questions of one, how much of its report, and how much of all reports. */
const ASKED = 20
const REPORT = 9000
const REPORTS = 300_000

type Fields = Record<string, unknown>
/** What is asked for of one direction, or was taken. */
interface Outlining extends Trying {
  /** What the direction said when it was asked for. */
  of: string
  /** By the name that the Task gives a Topic, its name. */
  topics?: Record<string, string>
  /** What is still to be written of an answer that was taken. Each part can be done twice. */
  after?: { at: string; outlines: { topic: string; outline: Fields }[]; event: string }
}
const text = z.string()
const outliningSchema = trying.extend({
  of: text,
  topics: z.record(text, text.refine(isPlain)).optional(),
  after: z
    .looseObject({ at: text, outlines: z.array(z.looseObject({ topic: text.refine(isPlain), outline: z.record(text, z.unknown()) })), event: text })
    .optional(),
})

/** A Project that is given to the Host, and what gives the page of a Topic and the results under it. */
interface Place {
  home: string
  project: string
  /** The directory `projects/` of the Host home. */
  projects: string
  research: string
  host: Host
  reader: { page(project: string, topic: string): Fields; rows(project: string, topic: string): Promise<Row[]> }
}

/** The Topic of another Project that a text names as `<project>/<topic>`, or nothing. */
export function elsewhere(named: string): { where: string; name: string } | undefined {
  const [, where, name] = /^([A-Za-z0-9_-][A-Za-z0-9._-]*)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(named) ?? []
  return where === undefined || name === undefined ? undefined : { where, name }
}

/** The directions of a Project, whatever their state. One that cannot be read may list what is private, and a name: it is not passed over. */
function directionsIn(project: string, research: string | undefined): { direction: string; words: string[]; topics: unknown[] }[] {
  const directory = research === undefined ? undefined : below(research, 'directions')
  return ymls(directory).map((file) => {
    try {
      const value = mapOf(join(directory!, file)) ?? {}
      return { direction: file.slice(0, -'.yml'.length), words: wordsOf(value.private), topics: Array.isArray(value.topics) ? value.topics : [] }
    } catch (error) {
      if (error instanceof Refused) throw refused(`${project}/research/directions/${file} cannot be used, and it may list what is private: ${whyOf(error)}`)
      throw error
    }
  })
}
/** The words of every direction of the Project, and of each other Project that one of `listed` is a Topic of. */
function wordsFor(projects: string, project: string, listed: readonly string[], own: readonly { words: string[] }[]): string[] {
  const others = new Set(listed.flatMap((key) => elsewhere(key)?.where ?? []))
  others.delete(project)
  const theirs = [...others].flatMap((where) => {
    const directory = below(projects, where)
    return directory === undefined ? [] : directionsIn(where, below(directory, 'research'))
  })
  return [...new Set([...own, ...theirs].flatMap(({ words }) => words))]
}
/**
 * What is private for a Task that the Host has thought over, a judgement, a report or the first outlines: one place for all of them.
 * It throws where a direction cannot be read. `listed` are the Topics that what is asked for is made from.
 */
export function privateOf(projects: string, project: string, research: string, listed: readonly string[], known: Names) {
  const own = directionsIn(project, research)
  const listedWords = wordsFor(projects, project, listed, own)
  // As the name of a Topic has them: a name of one word is looked for in names alone, for without its marks it can be another word.
  const names = listedWords.map(nameOf).filter(Boolean)
  const words = [...listedWords, ...names.filter((one) => one.includes('-'))]
  return {
    own,
    mask: maskOf(words, known),
    maskName: maskOf([...words, ...names], known),
    isPrivate: (whole: string) => privateIn(whole, words, known) !== undefined,
  }
}

/** What a direction lacks. */
interface Lacks {
  /** Its Topics without an outline, and those of another Project that no outline was made from. */
  own: string[]
  others: string[]
  /** Its Topics that have one, and how many new ones a program may think of yet. */
  there: string[]
  room: number
}
/** What the direction lacks, or nothing. The outlines are read only where its own file leaves that open. */
function lacksOf(project: string, research: string, direction: string, aims: Fields, topics: readonly string[]): Lacks | undefined {
  const directory = below(research, 'topics')
  const files = ymls(directory)
  // Of this Project by its bare name. What has a file has an outline, also one that cannot be used: it is not written over.
  const named = [...new Set(topics.map((key) => (key.startsWith(`${project}/`) ? key.slice(project.length + 1) : key)))]
  const left = named.filter((one) => !files.includes(`${one}.yml`))
  if (!left.length && aims.outlined) return undefined
  const outlines = files.map((file) => {
    try {
      const value = mapOf(join(directory!, file)) ?? {}
      const from = listOf(value.from, 'from', needed)
      return { topic: file.slice(0, -'.yml'.length), value, from: from.map((key) => (key.startsWith(`${project}/`) ? key.slice(project.length + 1) : key)) }
    } catch (error) {
      if (error instanceof Refused) throw refused('an outline of the Project cannot be used, and it may be one of this direction')
      throw error
    }
  })
  const taken = new Set(outlines.flatMap(({ from }) => from))
  const missing = left.filter((one) => !taken.has(one))
  if (!missing.length && aims.outlined) return undefined
  const mine = outlines.filter(({ value }) => value.direction === direction)
  const [own, others] = [missing.filter((one) => !one.includes('/')), missing.filter((one) => one.includes('/'))]
  const room = Math.max(0, NEW - mine.filter(({ value }) => value.made).length)
  if (!own.length && !room) {
    if (!others.length) return undefined
    throw refused(`it has ${NEW} Topics already that a program thought of, and only another one could take over what is left`)
  }
  return { own, others, there: mine.map(({ topic }) => topic).filter(isPlain), room }
}

/** What is asked of new Topics. One is needed where nothing else would be written, or what another Project found would be left. */
function newTopics({ own, others, room }: Lacks): { least: number; told: string } {
  if (!room) return { least: 0, told: ' No new ones.' }
  const some = room === 1 ? 'one new Topic' : 'one or two new Topics'
  if (others.length)
    return { least: 1, told: ` A TOPIC with a slash in its name belongs to another Project: give ${some} ("topic": null) that use what it found.` }
  if (!own.length) return { least: 1, told: ` Give ${some} ("topic": null).` }
  return {
    least: 0,
    told: ` Then at most ${room} new ${room === 1 ? 'one' : 'ones'} ("topic": null), only for a part of the direction that no Topic covers and that decides much. None is a good answer.`,
  }
}

const goalOf = (
  lacks: Lacks,
) => `Write the outline of each Topic of the direction, as a scientist writes a protocol before the search. ${WAY} One block fenced with json:
{"topics":[{"topic":"<the name after TOPIC, or null for a new one>","title":"","serves":"","serves_en":"","points":[{"ask":"","ask_en":""}],"accept":[""],"reject":[""],"why":""}]}
-${lacks.own.length ? ' One entry for every TOPIC without an outline, each still about its own subject.' : ''}${newTopics(lacks).told} "why" says in one Vietnamese sentence what a new one adds, and is "" for the others.
- title: Vietnamese, at most 80 characters; keep the present title of a Topic. serves_en: one English sentence, the decision the report will carry. serves: the same in Vietnamese, and it begins with "Quyết định".
- points: 4 to 8, each one thing that must be answered for that decision, narrow enough that public sources can answer it and that one can say whether it is answered, the one that decides most first. Together they are enough for the decision; nothing merely interesting. What the report already answers stays a point: its evidence is judged again. ask_en is in English, for the Workers that search, and ask is the same in Vietnamese.
- serves and ask are for a person who decides, not for a machine: plain and short, the way a Vietnamese scientist would ask it; terms that are used in English stay in English. Both texts of a pair say the same: every limit, number and name of the one is in the other, and nothing is added. An ask has at most 300 characters in each language.
- accept and reject: kinds of source that count and that do not, in Vietnamese, two to four of each.
- No name of a person, a company, a file, a machine or a private project in any field: they go to outside websites.`

/** The Task. Each text that is no fixed one goes through `mask`, before it is cut or written as JSON. */
function outlineTask(aims: Fields, lacks: Lacks, reports: readonly string[], today: string, mask: Mask, refusal?: string): Fields {
  const masked = maskedBy(mask)
  const texts = (key: string) => listOf(aims[key], `${key} of the direction`, needed).map(mask).join('; ')
  const title = needed(aims.title, 'title of the direction')
  const feedback = mapsOf(aims.feedback, 'feedback', (one, of) => mask(needed(one.text, `text${of}`)))
  return {
    title: first(line(masked`Đề cương cho hướng: ${title}`), 180),
    decides: 'What each Topic of the direction has to answer before it is done.',
    evidence: 'The direction and the reports in the context.',
    goal: goalOf(lacks),
    context: `${DATA}

Today is ${today}.

DIRECTION (the operator's, fixed): ${mask(title)}. ${mask(english(aims, 'goal', ' of the direction'))}
IN PLACE OR DECIDED ALREADY: ${texts('known') || 'nothing named'}
NOT OF INTEREST: ${texts('skip') || 'none'}
WHAT THE OPERATOR SAID OF IT: ${dumped(feedback)}

${reports.join('\n\n')}`,
    constraints: [
      'Use only the text given here and general knowledge of the field; state no fact as found.',
      ...(refusal === undefined ? [] : [refusedBefore(mask(refusal))]),
    ],
  }
}

const answerSchema = z.object({
  topics: z.array(
    z.object({
      topic: text.nullish(),
      title: text,
      serves: text,
      serves_en: text,
      points: z.array(z.object({ ask: text, ask_en: text })),
      accept: z.array(text),
      reject: z.array(text),
      why: text.nullish(),
    }),
  ),
})
/** Whether a text has more than `least` characters and at most `most`. */
const fits = (one: string, least: number, most: number) => {
  const { length } = [...one]
  return length > least && length <= most
}

/** The outlines that an answer gives, each with the name of its file, or a throw of the rule that it breaks. */
function outlinesIn(
  answer: string,
  { direction, topics, lacks, at }: { direction: string; topics: Record<string, string>; lacks: Lacks; at: string },
  mask: Mask,
  isPrivate: (whole: string) => boolean,
  isThere: (topic: string) => boolean,
): { topic: string; outline: Fields }[] {
  const got = blockOf(answer, answerSchema).topics
  const named = got.flatMap(({ topic }) => topic || [])
  if (named.length !== Object.keys(topics).length || new Set(named).size < named.length || !named.every((one) => Object.hasOwn(topics, one)))
    throw refused(`cần đúng một đề cương cho mỗi Topic chưa có đề cương (có ${Object.keys(topics).length} Topic như vậy)`)
  const [news, { least }] = [got.length - named.length, newTopics(lacks)]
  if (news > lacks.room) throw refused(`quá nhiều Topic mới: nhiều nhất ${lacks.room}`)
  if (news < least) throw refused('cần ít nhất một Topic mới')
  const names = new Set(Object.values(topics))
  return got.map((one, nth) => {
    const name = `đề cương thứ ${nth + 1}`
    const plain = (words: string) => line(composed(words))
    const [title, serves, serves_en, why] = [one.title, one.serves, one.serves_en, one.why ?? ''].map(plain) as [string, string, string, string]
    const [accept, reject] = [one.accept, one.reject].map((all) => all.map(plain)) as [string[], string[]]
    const points = one.points.map(({ ask, ask_en }) => ({ ask: plain(ask), ask_en: plain(ask_en) }))
    if (points.length < 3 || points.length > 8) throw refused(`${name} có ${points.length} điều: cần 3 đến 8`)
    for (const [n, { ask, ask_en }] of points.entries()) {
      if (!fits(ask, 10, 600) || !fits(ask_en, 10, 399))
        throw refused(`điều ${n + 1} của ${name} thiếu hoặc quá dài: ask cần 11 đến 600 ký tự, ask_en 11 đến 399`)
      if (!isVietnamese(ask)) throw refused(`ask của điều ${n + 1} của ${name} không phải tiếng Việt`)
    }
    if (!fits(title, 0, 110)) throw refused(`title của ${name} thiếu hoặc dài hơn 110 ký tự`)
    if (!fits(serves, 0, 600) || !fits(serves_en, 0, 600)) throw refused(`serves hoặc serves_en của ${name} thiếu hoặc dài hơn 600 ký tự`)
    if (!isVietnamese(serves)) throw refused(`serves của ${name} không phải tiếng Việt`)
    for (const [key, all] of Object.entries({ accept, reject }))
      if (!all.length || all.length > 8 || !all.every((each) => fits(each, 0, 300))) throw refused(`${key} của ${name} cần 1 đến 8 mục, mỗi mục tới 300 ký tự`)
    if (!fits(why, -1, 600)) throw refused(`why của ${name} dài hơn 600 ký tự`)
    // A mark in the answer stands for a word that the Worker did not read.
    const whole = [title, serves, serves_en, why, ...accept, ...reject, ...points.flatMap(({ ask, ask_en }) => [ask, ask_en])].join('\n')
    if (whole.includes(MARK) || isPrivate(whole)) throw refused(`${name} có thông tin riêng`)
    const topic = one.topic ? topics[one.topic]! : nameOf(mask(title))
    if (!one.topic) {
      // What stands between two words of the title is not in the name.
      if (isPrivate(topic)) throw refused(`${name} có thông tin riêng`)
      if (!topic) throw refused(`title của ${name} không có chữ nào để đặt tên cho Topic`)
      if (names.has(topic) || isThere(topic)) throw refused(`${name} là một Topic mới trùng tên với một Topic đã có`)
      names.add(topic)
    }
    const made = one.topic ? {} : { made: why || 'Topic mới của hướng', ...(lacks.others.length ? { from: lacks.others } : {}) }
    return {
      topic,
      outline: {
        ...{ title, direction, serves, serves_en, state: 'active', since: at, ...made, accept, reject },
        points: points.map((point, n) => ({ id: `P${n + 1}`, ...point, state: 'open' })),
      },
    }
  })
}

/** The texts of an outline that an answer gave, and the name of a new one. The name of another Topic in `from` is none of them. */
function textsIn({ topic, outline: { title, serves, serves_en, made, accept, reject, points } }: { topic: string; outline: Fields }): string {
  const asks = mapsOf(points, 'points', ({ ask, ask_en }) => [ask, ask_en])
  return [title, serves, serves_en, made, made && topic, accept, reject, asks].flat(2).map(said).join('\n')
}

/** What the direction says, apart from whether it is approved and whether it was outlined. */
function markOf({ state: _, approved: __, outlined: ___, ...rest }: Fields): string {
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex').slice(0, 16)
}

/** Takes one direction a step on. The answer is why its Topics get no outline yet, or nothing. */
async function outlineOne(
  { home, project, projects, research, host, reader }: Place,
  direction: string,
  aims: Fields,
  listed: readonly string[],
): Promise<string | undefined> {
  /** Whether it is approved now and no pause of it waits: the operator may have said something since its file was read. */
  const isApproved = () =>
    (waitsFor(home, project, research, direction) ?? 'approved') === 'approved' && mapOf(join(research, 'directions', `${direction}.yml`))?.state === 'approved'
  const name = `.outlines-${direction}`
  let one = stateOf(research, name)

  /** Writes what an answer gave, where the direction is approved still. The direction says last that it was done, and then the record. */
  const finish = ({ at, outlines, event }: NonNullable<Outlining['after']>): undefined => {
    if (!isApproved()) return
    // One that its readers could not take is not begun.
    for (const { topic, outline } of outlines) outlineOf(project, outline, `${topic}.yml`)
    const change = changing(research, 'directions', direction, (document) => {
      document.set('outlined', at)
      return true
    })
    if (typeof change === 'string') throw refused(change)
    const directory = below(research, 'topics') ?? join(research, 'topics')
    mkdirSync(directory, { recursive: true })
    for (const { topic, outline } of outlines) {
      const file = join(directory, `${topic}.yml`)
      if (!lstatSync(file, { throwIfNoEntry: false })) writeWhole(file, yamlOf(outline))
    }
    change()
    append(research, [event])
    rmSync(join(research, 'state', `${name}.json`), { force: true })
  }
  /** What the directions list as they stand, and what follows for a text and for a name. Nothing is asked or taken where one cannot be read. */
  const rulesNow = () => {
    // Its own first: what is wrong with that is told as it is.
    wordsOf(aims.private)
    const { own, ...rules } = privateOf(projects, project, research, listed, host.names)
    return {
      ...rules,
      /** The Topics that the other directions of the Project list. */
      named: new Set(
        own
          .flatMap((each) => (each.direction === direction ? [] : each.topics.map(said)))
          .map((key) => (key.startsWith(`${project}/`) ? key.slice(project.length + 1) : key)),
      ),
    }
  }
  if (one?.after) {
    if (!isApproved()) return undefined
    const { isPrivate, named } = rulesNow()
    const isTaken = ({ topic, outline }: { topic: string; outline: Fields }) =>
      outline.made !== undefined && named.has(topic) && !lstatSync(join(research, 'topics', `${topic}.yml`), { throwIfNoEntry: false })
    if (!one.after.outlines.some((each) => isPrivate(textsIn(each)) || isTaken(each))) return finish(one.after)
    // It waited, and since then a word of it became private or another direction listed a new Topic of it: it is asked for anew, as of another wording.
    one = { ...one, of: '' }
    delete one.after
  }

  const lacks = lacksOf(project, research, direction, aims, listed)
  // Somebody else wrote what was asked for.
  if (!lacks) return one && void rmSync(join(research, 'state', `${name}.json`), { force: true })
  if (!isApproved()) return undefined
  if (!isPlain(direction)) throw refused('the name of its file is not of lowercase letters and digits with single hyphens between them')
  const of = markOf(aims)
  // What is asked for, or was refused, is of another wording: a new row begins.
  if (one && one.of !== of) one = { ...one, try: one.try + (one.try % 2), failed: one.failed ?? timeOf(host) }
  const keep = () => writeState(research, name, `${JSON.stringify(one, null, 2)}\n`)

  /** What the Task tells of each Topic, those without an outline first. */
  const reportsOf = async (topics: Record<string, string>, { mask, maskName }: Pick<ReturnType<typeof rulesNow>, 'mask' | 'maskName'>): Promise<string[]> => {
    const all = [
      ...Object.entries(topics).map(([label, topic]) => ({ label, where: project, topic, has: false })),
      ...lacks.others.map((key) => {
        const named = elsewhere(key)
        if (!named || below(projects, named.where) === undefined) throw refused('a Topic that it lists is of a Project that is not there')
        return { label: maskName(key), where: named.where, topic: named.name, has: false }
      }),
      ...lacks.there.map((topic) => ({ label: maskName(topic), where: project, topic, has: true })),
    ]
    const most = Math.min(REPORT, Math.floor(REPORTS / all.length))
    const told: string[] = []
    for (const { label, where, topic, has } of all) {
      const page = reader.page(where, topic)
      const asked = new Set<string>()
      // A Question that was asked again and again is one title: not every record is opened for it.
      for (const row of (await reader.rows(where, topic)).slice(0, 2 * ASKED)) {
        const title = (await host.task(row.work))?.title
        if (title !== undefined && asked.size < ASKED) asked.add(line(mask(title)))
      }
      const title = isText(page.title) ? line(mask(page.title)) : label
      told.push(`=== TOPIC ${label}: ${title}${has ? ' (has an outline already, do not give one)' : ''}
Questions asked: ${[...asked].join('; ') || 'none'}
Report now:
${first(mask(said(page.note)), most) || 'none'}`)
    }
    return told
  }
  /** By what the Task calls them, its Topics without an outline. */
  const calledBy = (maskName: Mask) =>
    Object.fromEntries(
      lacks.own.map((topic, n) => {
        // A name that holds what is private is not told: a number stands for it.
        let label = maskName(topic) === topic ? topic : `topic-${n + 1}`
        while (label !== topic && lacks.own.includes(label)) label = `${label}-x`
        return [label, topic]
      }),
    )

  const came = await think<Outlining>(
    one,
    {
      name: 'outlines',
      step: 'outline',
      put: (next) => (one = next),
      // A day later the answers that were refused still count, and the reason goes along.
      begin: async () => ({ of, ...(one?.of === of && one.refused ? { refused: one.refused, why: one.refusal ?? one.why } : {}) }),
      async task(next) {
        const rules = rulesNow()
        next.topics = calledBy(rules.maskName)
        return outlineTask(aims, lacks, await reportsOf(next.topics, rules), timeOf(host).slice(0, 10), rules.mask, next.why)
      },
      take(taken, work, answer) {
        const at = timeOf(host)
        const topics = taken.topics ?? {}
        let outlines: ReturnType<typeof outlinesIn> = []
        // Before the answer is judged: that these cannot be read is no fault of it.
        const { mask, isPrivate, named } = rulesNow()
        const isThere = (topic: string) =>
          // One that another direction lists is to get an outline from that.
          named.has(topic) ||
          [
            ['research/topics', `${topic}.yml`],
            ['research/state', `${topic}.json`],
            ['learning', `${topic}.yml`],
          ].some(([part, file]) => lstatSync(join(projects, project, part!, file!), { throwIfNoEntry: false }) !== undefined)
        const why = refusalOf(() => {
          outlines = outlinesIn(answer, { direction, topics, lacks: { ...lacks, own: Object.values(topics) }, at }, mask, isPrivate, isThere)
        })
        if (why !== undefined) return why
        const event = eventLine(at, 'outline', { direction, work, topics: outlines.map(({ topic }) => topic) })
        one = { try: taken.try, of, work, after: { at, outlines, event } }
        keep()
        return undefined
      },
      rests: (why) => why,
      isOver: (failed) => failed.of !== of,
      until: 'once the direction or what was said of it changes',
    },
    { host, project, topic: direction, isPrivate: (whole) => rulesNow().isPrivate(whole), keep },
  )
  return came === true ? finish(one!.after!) : came
}

/** What is remembered of the outlines of a direction, or nothing. */
function stateOf(research: string, name: string): Outlining | undefined {
  const bytes = bytesOf(research, name)
  if (!bytes) return undefined
  try {
    const saved = JSON.parse(bytes.toString())
    if (outliningSchema.safeParse(saved).success) return saved as Outlining
  } catch {
    // The words of the parser quote the file.
  }
  throw refused('what the Host remembers of them cannot be read')
}

/** Takes each direction of a Project that is approved a step on. The answer is why one gets no outlines yet, by its name. */
export async function outlineDirections(place: Place): Promise<Map<string, string>> {
  const stands = new Map<string, string>()
  const { project, research } = place
  const directory = below(research, 'directions')
  for (const file of ymls(directory)) {
    const direction = file.slice(0, -'.yml'.length)
    let aims: Fields
    let topics: string[]
    try {
      aims = mapOf(join(directory!, file)) ?? {}
      ;({ topics } = directionOf(project, aims, file))
    } catch (error) {
      // The list of what could not be read names it, and nobody knows whether it is approved.
      if (error instanceof Refused) continue
      throw error
    }
    if (aims.state !== 'approved') continue
    try {
      const why = await outlineOne(place, direction, aims, topics)
      if (why !== undefined) stands.set(direction, `its Topics get no outline yet: ${why}`)
    } catch (error) {
      stands.set(direction, `its Topics get no outline yet: ${whyOf(error)}`)
    }
  }
  return stands
}
