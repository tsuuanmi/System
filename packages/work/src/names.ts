/** What the refs of Workers say, and the one place that knows a former name: that of the Workflow `operations`. */

/** What stood behind the former name in a capability `<workflow>.<step>` and in a program `<workflow>/<step>`. */
const STEP = String.raw`(?:\.(?:measure|faults|report|verdict)|/(?:measure|faults|verdict))`
const FORMER = new RegExp(`^engineering(?=${STEP}?$)`)
const FORMER_IN_TEXT = new RegExp(String.raw`(?<![\w./-])engineering(?=${STEP}(?![\w/-]|\.\w))`, 'g')

/**
 * The name of now of a Workflow, a capability or a program; any other name as it is. Settings and stored Works can hold the
 * former name, which is only read: nothing new is written under it.
 */
export const currentName = (name: string): string => name.replace(FORMER, 'operations')

/** A text with the names of now of the capabilities and programs it names, such as a recorded reason; a path in it stays. */
export const currentNames = (text: string): string => text.replace(FORMER_IN_TEXT, 'operations')

/** Who answers a Worker's steps: the part of its ref before the slash. */
export const providerOf = (ref: string): string => ref.split('/')[0]!

/** Whether a Worker is a program of the Host, which answers for no provider and has no Account: those of `packages/verification`. */
export const isProgram = (ref: string): boolean => ['citations', 'operations'].includes(providerOf(currentName(ref)))
