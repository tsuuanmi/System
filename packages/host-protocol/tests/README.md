# @system/host-protocol tests

Over a real Unix socket, with a Host on the in-memory stand-ins of
[test support](../../testing/support/README.md):
- `client.test.ts`: the Host client (`@system/host-protocol/client`): reconnecting, read-only reads during an upgrade, `commandId` repeats, the operator socket;
- `transport.test.ts`: handshake, framing limits, error codes, out-of-order
  answers, and the client's "not running" and timeout errors;
- `operations.test.ts`: the operation table with fake Workers. Every method
  round-trips (the table is iterated, so a new row is covered); agents are refused every `operator` row (and `worker` rows are refused on the caller socket); a repeated
  `commandId` gives one Work; `work.events` follows a Work to the state
  `work.show` has; a closed client leaves its Work running;
- `operations.test.ts` also: a client that reads `work.events` from its cursor loses nothing, and `work.show` shows a running attempt's progress and stall flag;
- `api.test.ts`: every row of the table says what it does and declares its Authority.
