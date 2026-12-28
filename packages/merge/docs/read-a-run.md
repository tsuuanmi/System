---
summary: What the lines and the exit status of the merge program mean, and what to do about a head it tried
covers: [packages/merge/src/index.ts]
related: ["[[packages/merge/docs/what-a-run-does]]", "[[packages/gate/docs/conditions]]"]
---
# Read what a run says

Part of [merge](../README.md). Code: `src/index.ts`. A run prints how many drafts there are, why nothing is merged or joined when that holds for the whole run, and one line for each ready pull request:

```text
#<number> <head> <what>: <reason>
```

| `<what>` | Means |
| --- | --- |
| `merge`, with `--merge` `merged` | The gate answers `merge`, and it is the lowest number of those that no run tried at this head and that did not change since the answer |
| `join`, with `--merge` `joined` | The run of `check` no longer covers the join with `dev`, by the gate's line that names the commit it tested, and that is its only `missing:`. It is the lowest number of those that no run tried at this head, that did not change since and that GitHub did not refuse |
| `wait` | Something is missing, `check` on `dev` has not succeeded, another goes first, an earlier run tried this head, its head branch is `main` or `dev` and needs a join, somebody closed, merged or changed it meanwhile, or it could not be judged, merged or joined |
| `ask` | The gate answers `ask` and no run tried this head, it goes into another branch than `dev`, or it comes from another repository |

## The exit status

It is 0 when every pull request was judged and nothing that was tried failed. It is 1 when:

- something could not be read, or the call is wrong;
- a merge or a join failed or its outcome is not known, also of a pull request that was judged;
- the list was cut at 1000;
- the lock was not free;
- the run was stopped.

A join that GitHub refuses with status 422, such as for a conflict, and a head that an earlier run tried leave it 0 and are only named.

## A head that was tried

**Each head is tried once.** The comment is written before the merge, and a later run that finds it for the present head writes nothing for that pull request, whatever the gate answers: no comment, no merge and no join, which would make a new head to try. So a merge that GitHub refused, one whose outcome is not known and a run stopped between the two leave one comment, and hold back no other pull request.

Each later run in which the gate gives an answer for that head says `wait`, that an earlier run tried it and that a Coordinator looks. The Coordinator does one of these:

- merges it by hand;
- pushes a new head or joins `dev` into it, which is tried anew;
- deletes the comment, after which the same head is.

### Which comment counts

Only one by the program's own account or by one that GitHub calls an owner, member or collaborator of the repository. Other comments hold nothing back, however many or long.

It is known by its first line and by the words that name the head. An edit that leaves both changes nothing; one that breaks either is as if the comment were deleted, and one that names another head there marks that head as tried instead. When the comments cannot be read, nothing is written for that pull request.
