import { text } from 'node:stream/consumers'

import { run } from './run'

process.exitCode = await run(process.argv.slice(2), {
  out: (message) => process.stdout.write(`${message}\n`),
  err: (message) => process.stderr.write(`${message}\n`),
  readStdin: () => text(process.stdin),
})
