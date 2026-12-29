---
summary: Why a website Attempt failed, who may take the step next, and when an answer counts as none
covers: [packages/website/src/errors.ts, packages/website/src/answer.ts]
related: ["[[packages/website/docs/run-a-turn]]", "[[packages/work/README]]"]
---
# Failures

Part of [website](../README.md). A failed turn ends the Attempt, and the Worker does not repeat it. Another Worker may safely take the step even when the website has taken the turn: a website step only writes a text.

| Kind | What gives it | What follows |
| --- | --- | --- |
| `signed-out` | No login, or one with a character no header can hold, such as a line break; 401, 403, a redirect; an HTML page or a Cloudflare challenge in place of an answer | A person must [sign in again](sign-in.md#copy-a-login); another Account may take the step |
| `quota` | 429, but for a connection that Muse refuses, which is `overloaded`; an error that names a usage limit | The Account rests, until the reset when one is named; another may take the step |
| `too-long` | 413; an error that says the text is too long | Another provider may take the step; the Account does not rest |
| `overloaded` | 5xx, 408, the time limit, a lost connection, a stream that ended early, an error reported on the turn, a turn without text, [no report](#when-an-answer-is-no-report), a [machine](other-machine.md#when-it-fails) that is away | The Account [rests](../../work/docs/accounts.md#how-long-an-account-rests), another may take the step |
| none | Another 4xx or an error code that says the request is wrong; a proof-of-work or WAF challenge the Worker does not answer; output that cannot be read | The Work ends |

## When an answer is no report

A website may only announce the work, ask whether it may, or refuse. In a step that asks for a report, such a text is `overloaded`. It is told by its form; all of these must hold:

- at most 300 characters;
- no line that begins with `>`, and no `http://` or `https://` address;
- not both lines of a synthesis, such as `Decision: cannot tell` and `Evidence: 0 of 3 found`, each at the start of a line.

**A step asks for a report** when it reads no earlier text and its instructions ask for `Source:`, or when it reads earlier texts and is told to keep passages "by its label".
