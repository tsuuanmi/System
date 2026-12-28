---
summary: Run the program that lets listed devices ask the language model of a machine without a Host, and read its faults and its log
covers: [packages/mcp/src/gateway.ts, packages/mcp/bin/gateway.ts]
related: ["[[packages/mcp/README]]", "[[packages/mcp/docs/serve-devices]]"]
---
# Ask a model

Part of [mcp](../README.md). Code: `src/gateway.ts`, `bin/gateway.ts`. For a machine that runs a language model and no Host. A device that holds private notes asks that model about them over MCP. The question does not pass through the Host's machine.

## Run it

It needs a checkout with its packages installed and Node 24, but no Host and no Host home. It does not start, stop or configure the model server, which is `llama-server` of llama.cpp or one that answers `POST /v1/chat/completions` in the same way.

```sh
node packages/mcp/bin/gateway.ts settings.json
```

```json
{
  "listen": { "address": "192.0.2.10", "port": 8445 },
  "model": "http://127.0.0.1:8080",
  "devices": [
    { "name": "laptop", "tools": ["model_ask"], "token": "sha256:<the 64 hex digits>", "until": "2027-01-26" }
  ]
}
```

## Settings

| Setting | Meaning |
| --- | --- |
| `listen.address` | The one IP address of the machine to listen on. A name is refused, and so is an address that listens for everybody, such as `0.0.0.0` or `::` |
| `listen.port` | The port. 0 takes a free one, which the first line on stderr says |
| `model` | The address of the model server: `http://`, an IP address of loopback and the port. A name is refused, `localhost` too |
| `devices` | The entries. `name`, `token` and `until` have the rules of [the row's](../README.md#settings); the last day is one of the program's time zone |
| `devices[].tools` | What the entry may use: a list of `model_ask`, the one value there is |

The file is read once, at the start. One that is not JSON or does not fit, has an unknown setting, or has two entries with one name or one token ends the program with exit code 2 and a reason that repeats no value. An address that it cannot listen on ends it with exit code 1.

## The tool

`model_ask` takes `system`, `prompt` and `max_tokens`, from 1 to 8192. It gives `text`, `model` and `finish`, which is `stop` for a whole answer and `length` for one cut at `max_tokens`.

- One question is worked on at a time, whichever device asks.
- The request to the model server ends when the client closes its connection, or after 10 minutes. A client of the 2025 handshake that cancels a call and keeps the connection does not end it.
- The answer begins only when it is whole. So a client of the stateless form that asks with Node's `fetch` gives up after five minutes by default, with `HeadersTimeoutError`. One of the 2025 handshake is not cut then.

A fault is a tool error with a fixed text, which repeats nothing of the question or of the model server:

| Begins with | When |
| --- | --- |
| `busy` | The model server does not answer at its address, answers 503 (it loads its model) or 429, or works on another question that came through the program |
| `too_long` | The text does not fit the context of the model: the server answers 400 with `exceed_context_size_error` |
| `failed` | Any other fault: arguments that do not fit the schema, the time limit, an answer over 4 MiB or without a text |

## The log

Each call that reaches the tool is one line of JSON on stdout, with the time, the name of the entry, the number of characters of the question and the answer, the seconds and an `outcome`: `answered`, `busy`, `too_long`, `failed`, or `gone` for a client that went away.

No text of a question or an answer, no token and no hash is in it, and the program writes no file. A request refused with 401 leaves no line. When what reads stdout goes away, the program goes on answering, without a log. What the model server keeps is its own matter.

## Who can reach it

Every account of the machine, and every device that the network lets through to the address. The token refuses them: without one of an entry, or past its last day, a request gets 401 before its body is read, under any path. A body over 4 MiB gets 413.

- **It speaks plain HTTP.** Use an address of the tailnet, where Tailscale encrypts the traffic between machines. On another network the token and the notes can be read on the way.
- **The model server has no such guard.** Accounts of its machine can ask it directly, and a program that takes its port while it is not running gets the questions.
