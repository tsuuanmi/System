---
summary: Run the program that lets listed devices ask the language model of a machine without a Host, and read its faults and its log
covers: [packages/mcp/src/gateway.ts, packages/mcp/bin/gateway.ts]
related: ["[[packages/mcp/README]]", "[[packages/mcp/docs/serve-devices]]"]
---
# Ask a model

Part of [mcp](../README.md). For a machine that runs a language model and no Host. A device that holds private notes asks that model about them over MCP; the question does not pass through the Host's machine.

## Run it

It needs a checkout with its packages installed and the Node of the repository. It does not start, stop or configure the model server: `llama-server` of llama.cpp, or one that answers `POST /v1/chat/completions` in the same way.

```sh
node packages/mcp/bin/gateway.ts settings.json
```

```json
{
  "listen": { "address": "192.0.2.10", "port": 8445 },
  "model": "http://127.0.0.1:8080",
  "devices": [
    { "name": "laptop", "tools": ["model_ask"], "token": "sha256:<the 64 hex digits>", "until": "<YYYY-MM-DD>" }
  ]
}
```

| Setting | Meaning |
| --- | --- |
| `listen.address` | One IP address of the machine. A name is refused, and so is one that listens for everybody, such as `0.0.0.0` or `::` |
| `listen.port` | The port. 0 takes a free one, which stderr names |
| `model` | The model server: `http://`, an IP address of loopback and the port. A name is refused, `localhost` too |
| `devices` | The entries. `name`, `token` and `until` have the rules of [the row's](../README.md#settings), in the program's time zone |
| `devices[].tools` | What the entry may use: `model_ask` |

The file is read once, at the start: restart the program after a change, also to take a device back.

## Who can reach it

Every account of the machine, and every device that the network lets through. Without a token of an entry, or past its last day, a request gets 401 before its body is read. A body over 4 MiB gets 413.

- **It speaks plain HTTP.** Use an address of a network that encrypts the traffic between machines, such as a tailnet. On another the token and the notes can be read on the way.
- **The model server has no such guard.** Accounts of its machine can ask it directly, and a program that takes its port while it is not running gets the questions.

## The tool

`model_ask` takes `system`, `prompt` and `max_tokens`, from 1 to 8192. It gives `text`, `model` and `finish`: `stop` for a whole answer, `length` for one cut at `max_tokens`. It works on one question at a time, for at most 10 minutes. Nothing is sent before the answer is whole, so give the client a limit as long.

A fault begins with `busy` (no answer from the model server, or another question is worked on), `too_long` (for the context of the model) or `failed`.

## The log

Each call is one line of JSON on stdout, without the text, a token or a hash. A request refused with 401 leaves none. What the model server keeps is its own matter.
