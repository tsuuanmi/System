// A fake release of the command line: it prints how it was called. With `FAKE_SOCKET_MODULE` set, `host status` asks the
// Host of the home instead, as the real one does.
if (process.env.FAKE_SOCKET_MODULE && process.argv.slice(2).join(' ') === 'host status') {
  const { call, socketPath } = await import(process.env.FAKE_SOCKET_MODULE)
  console.log(JSON.stringify(await call(socketPath(process.env.SYSTEM_HOME!), 'host.status', {}, { timeoutMs: 5000 }), null, 2))
} else console.log(JSON.stringify({ bin: 'cli', args: process.argv.slice(2), root: import.meta.dirname + '/../../..', home: process.env.SYSTEM_HOME }))
