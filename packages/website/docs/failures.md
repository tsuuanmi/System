---
summary: Why a website Attempt failed, who may take the step next, and when an answer counts as none
covers: [packages/website/src/errors.ts, packages/website/src/answer.ts]
related: ["[[packages/website/docs/run-a-turn]]", "[[packages/work/README]]"]
---
# Failures

Part of [website](../README.md). Code: `src/errors.ts`, `src/answer.ts`. A failed turn ends the Attempt, and the Worker does not repeat it. `work` decides who takes the step next. That is safe even when the website may have taken the turn, because a website step only writes a text.

| Kind | What gives it | What follows |
| --- | --- | --- |
| `signed-out` | No login, or one with a character no header can hold, such as a line break or an ellipsis that a terminal put there (no request is made); 401, 403, a redirect; an HTML page or a Cloudflare challenge in place of an answer | A person must [sign in again](sign-in.md#copy-a-login). Another Account may take the step |
| `quota` | 429; an error that names a usage limit, not one that names only usage policies | The Account rests, until the reset when one is named. Another may take the step |
| `too-long` | 413; an error that says the text is too long; a text over [Muse's limit](muse.md#the-longest-text) | Another provider may take the step. The Account does not rest |
| `overloaded` | 5xx, 408, the time limit, a connection that failed or broke off, a stream that ended early, an error the website reports on the turn (a content filter too), a turn without text, [no report](#when-an-answer-is-no-report), a [machine](other-machine.md#when-it-fails) that is away | The Account [rests](../../work/docs/accounts.md#how-long-an-account-rests), another may take the step |
| none | Another 4xx or an error code that says the request is wrong, a proof-of-work or WAF challenge the Worker does not answer, output of Muse that cannot be read | The Work ends |

A reason after an error that is not the website's names the error's class, message and cause code, redacted. What differs by provider is on its page.

## When ChatGPT blocks an account

An error of ChatGPT that says the account is blocked, also in the body of a 401 or 403 to the turn itself, is `signed-out` and [pauses the provider](../../work/docs/accounts.md#when-a-provider-blocks-an-account). The body of a 401 or 403 to an earlier call is not read. A turn on another machine is `signed-out` only: the answer from there does not carry the block, so the provider is **not** paused.

## When an answer is no report

A website agent may end its turn with a text that only announces the work, asks whether it may, or refuses. In a step that asks for a report, such a text is `overloaded`, with the text in the reason.

It is told by its form, whatever its words. All of these must hold:

- at most 300 characters;
- no line that begins with `>`, and no `http://` or `https://` address;
- not both lines of a synthesis, such as `Decision: cannot tell` and `Evidence: 0 of 3 found`, each at the start of a line.

Of 1716 research reports read on 2026-12-22, 47 had this form and none was a report. The longest had 212 characters, and the next shortest text without a quotation or address 1798. A report that says it found nothing in so few words is handed on too. An announcement that holds an address is taken as an answer.

**A step asks for a report** when it reads no earlier text and its instructions ask for `Source:`, or when it reads earlier texts and is told to keep passages "by its label". These are `report` and `synthesis` of `research` and the first step of `attest`. Any other step may be answered in a line.

Two providers have a rule beside this one:

- **Gemini**, in every step: an answer with a card with a button, and nothing else but a text of this form, is no answer.
- **Muse** [waits for a report](muse.md#which-reply-is-the-answer) before it gives up.
