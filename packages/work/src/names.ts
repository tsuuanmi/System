/** What the refs of Workers say, and the one place that knows a former name: that of the Workflow `operations`. */

/**
 * The name of now of a Workflow, of a capability `<workflow>.<step>` or of a program `<workflow>/<step>`; any other name as
 * it is. Settings and stored Works can hold the former name, which is only read: nothing new is written under it.
 */
export const currentName = (name: string): string => name.replace(/^engineering(?=[./]|$)/, 'operations')

/** A text with the names of now of the capabilities and programs it names, such as a recorded reason; a path in it stays. */
export const currentNames = (text: string): string => text.replace(/(?<![\w./-])engineering[./](?:measure|faults|report|verdict)(?![\w/-]|\.\w)/g, currentName)

/** Who answers a Worker's steps: the part of its ref before the slash. */
export const providerOf = (ref: string): string => ref.split('/')[0]!

/** Whether a Worker is a program of the Host, which answers for no provider and has no Account: those of `packages/verification`. */
export const isProgram = (ref: string): boolean => ['citations', 'operations'].includes(currentName(providerOf(ref)))
