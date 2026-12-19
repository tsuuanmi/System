console.log(JSON.stringify({ bin: 'mcp', args: process.argv.slice(2), root: import.meta.dirname + '/../../..', home: process.env.SYSTEM_HOME }))
