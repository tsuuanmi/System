---
summary: How to answer research on the page, and which file a press leaves for the program that takes it
covers: [packages/ui/src/feedback.ts, packages/ui/src/page/script/feedback.js]
---
# Answer research

It needs the setting `feedback`, or `--feedback` by hand, beside `schedules`. First read [who can press then](who-can-reach-it.md#who-can-answer-research). Only a Project with a folder `research/` in its folder of the Host home takes a press.

| Where | What you can press |
| --- | --- |
| The top of the list of Goals | **New direction**: choose the Project, write what you want to find out, and press Start. That approves it at once |
| A goal, which is a direction | Proposed: **Approve** or **Not now**. Approved: **Pause**. Paused: **Approve** |
| A goal and a Topic | **Feedback**, and Send |
| Home, where each thing that waits [opens](what-it-shows.md#home) | A proposed direction, a proposed result and one that is done, both of development or operations: what stands below for it |
| A proposed result of development or operations, in **For you** of its goal or of what has none, and at its Topic | **Approve**, **Later** or **Drop** |
| A proposed insight, in **For you** of its goal or of what has none, and at its Topic | **Use** or **Drop** |
| A result of development or operations that is done, in **For you** and at its Topic | **Used** or **Not used**. After seven days without a press it says "Not used" and keeps both ([how that is counted](../../research/docs/directions.md#hand-in-what-the-operator-said)) |
| An answered result | **Change**, which brings its buttons back. An insight that is done has none |

- **A press shows at once,** on Goals and Home, though it is done only when its file was taken. A new direction is a row "Starting" until then.
- **"was not carried out"** at a thing means that the press was refused. It stands there for a week or until a later press about the same thing. A new direction keeps its text there: copy it to start it again. The reason is in the file. While `inbox/taken/` cannot be read, no refusal is told, for a later press may have ended it: the list says that the folder was left out.
- **What you typed stays** until it was sent, as long as the page is not loaded anew. A text has at most 1,000 characters.
- **"This changed since the page was read"** means that the title or the state is another one now. Nothing was kept: look again, then press again.
- **"Some of your answers on research were not read"** on Home means that `inbox/` or a file that waits in it cannot be read. What you answered then stands as if you had not. The list of Goals and the page of a Topic name the file and say why.
- A result has no buttons where its entry in `outcomes.yml` has no `id` of letters, digits, `-` and `_`, where another result of its Topic has the same, or where the page does not know its kind.

## The file of a press

Each press is one file `projects/<project>/research/inbox/<id>.json` in the Host home, at mode 0600. It appears whole, replaces none and is not changed by the page afterwards. A session leaves the same file with [`research.say`](../../research/docs/directions.md), with `by: session`:

```json
{
  "id": "p-0123456789abcdef",
  "at": "2026-01-15T09:00:00.000Z",
  "by": "dashboard",
  "kind": "approve",
  "direction": "orders",
  "shown": { "title": "Fewer lost orders", "words": "Approve", "state": "proposed" }
}
```

| `kind` | Its fields |
| --- | --- |
| `direction` | `goal`, your words |
| `approve`, `pause` | `direction` |
| `feedback` | `direction` or `topic`, and `text` |
| `answer` | `outcome`, the ID of the result, its `topic`, and `said`: `used`, `unused`, `dropped`, `approved` or `later` |

`shown` is what stood there when it was pressed: the title, up to 300 characters, the words on the button and the state. The state of a Topic says how far its outline is, and is empty in a file of a session.

In a Project that is [given to the Host](../../research/docs/rounds.md#give-a-project-to-the-host) the Host [takes the files](../../research/docs/directions.md#when-the-host-carries-a-word-out) at its next look, in another one a program outside the Host. Each is moved under the same name to `inbox/taken/` or `inbox/refused/`, with `taken` added: `at`, `result` (`done` or `refused`) and `why`. Where neither does it the presses wait, and with 50 waiting in a Project neither the page nor a session leaves more there.
