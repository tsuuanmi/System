---
id: ADR-0041
type: decision
status: accepted
date: 2026-12-10
summary: "A new Item's ID is i-<n>, an increasing whole number per repository that the Host allocates in item.new and never gives twice; existing IDs stay; the topic is in the title and the group in the Intent."
related: [ADR-0029, ADR-0033]
---

# The Host allocates Item IDs

Settled by the operator on 2026-12-10 (Intent `79907bcfe599`). Not built yet: Item `i-1` carries it out.

## Context

The unit of parallel work is the Item: several Ready Items run at once, each as its own Work. An Item's ID is
`<topic>-<number>`, picked by the calling session, which must itself check that no file, no `STATUS.md` line and no
earlier Work has it. Two sessions that write Items at the same time can pick the same ID, and a reused ID has
already cost an Escaped defect (flaky-3). The ID is in the file name, in test names, in commit messages and in the
record of every Work for the Item, so it cannot be changed later.

## Decision

1. **A new Item's ID is `i-<n>`.** `n` is a whole number that only grows, written without leading zeros and counted
   per repository. The form matches the Item ID pattern that exists, so the Host of the previous release reads it.
2. **The Host allocates it.** `item.new` given an Item without an `id` gives it the next one and returns it. An ID is
   never given twice for a repository, also when the first file was deleted or never committed.
3. **Existing IDs stay.** No Item is renamed; an `id` given to `item.new` is still accepted.
4. **The ID carries no meaning.** The topic is in `title` and the group in `intent`; what shows an Item to a person
   shows the ID with its title.
5. **A split gives flat IDs.** The parts of a split Item get new IDs; they are related by the same `intent`, and by
   `after` only for a real dependency.

## Considered

- **`I1`, `T001`:** an upper-case or unhyphenated ID does not match the Item ID pattern, so it would need a schema
  change spread over two releases. Zero padding fixes a width in advance. `T` reads as Task, which an Item is not
  ([GLOSSARY](../../GLOSSARY.md)).
- **Hierarchical IDs (`i-12.1`):** they need rules for a second split and for the Item that was split.
- **The caller counts:** two sessions give the same number; only the Host sees both.
- **A random ID (UUID):** no clash, but a person cannot say or remember it.

## Consequences

- The rule "pick an unused ID" of the skill `item-line` goes when `i-1` is merged.
- An ID no longer says which Items belong together: `items.query` by Intent does.
