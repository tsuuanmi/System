import type { ZodError } from 'zod'

/** The issues of a zod error as one line: `path.to.field: message`, issues joined by `; `; an empty path reads as `root`. */
export function describeIssues(error: ZodError, root = '(root)'): string {
  return error.issues.map((issue) => `${issue.path.join('.') || root}: ${issue.message}`).join('; ')
}
