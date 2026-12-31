---
summary: How to answer Research on the page, and which file a press leaves for the program that takes it
covers: [packages/ui/src/feedback.ts, packages/ui/src/page/script/feedback.js]
---
# Answer Research

It needs the setting `feedback`, or `--feedback` by hand, beside `schedules`. First read [who can press then](who-can-reach-it.md#who-can-answer-research). Only a Project with a folder `research/` in its folder of the Host home takes a press.

| Where | What you can press |
| --- | --- |
| The top of the list of Research | **New direction**: choose the Project, write what you want to find out, and press Start. That approves it at once |
| A direction | Proposed: **Approve** or **Not now**. Approved: **Pause**. Paused: **Approve** |
| A direction and a Topic | **Feedback**, and Send |
| A proposed result, in **For you** of its direction or of the other Topics, and at its Topic | An insight: **Use** or **Drop**. Of development and operations: **Approve**, **Later** or **Drop** |
| An answered result | **Change**, which brings its buttons back. One that is done has none |

- **A press shows at once,** on Research and Home, though it is done only when the program took its file. A new direction is a row "Starting" until then.
- **"was not carried out"** at a thing means that the program refused the press. It stands there for a week or until a later press about the same thing. Feedback on a direction and its approval or pause are two things. A new direction keeps its text there: copy it to start it again. The reason is in the file.
- **What you typed stays** until it was sent, as long as the page is not loaded anew. A text has at most 1,000 characters.
- **"This changed since the page was read"** means that the title or the state is another one now. Nothing was kept: look again, then press again.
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
| `answer` | `outcome`, the ID of the result, its `topic`, and `said`: `used`, `dropped`, `approved` or `later` |

`shown` is what stood there when it was pressed: the title, up to 300 characters, the words on the button and the state. The state of a Topic says how far its outline is, and is empty in a file of a session.

A program outside the Host takes the files. It moves each under the same name to `inbox/taken/` or `inbox/refused/`, with `taken` added: `at`, `result` (`done` or `refused`) and `why`. Without such a program the presses wait, and with 50 waiting in a Project neither the page nor a session leaves more there.
