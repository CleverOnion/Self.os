import { copyFileSync, mkdirSync } from 'node:fs'
import { build, context } from 'esbuild'

mkdirSync('dist', { recursive: true })
for (const name of ['index.html', 'main.css', 'THREE-LICENSE.txt']) {
  copyFileSync('src/' + name, 'dist/' + name)
}
const config = {
  entryPoints: ['src/entry.js'], bundle: true, format: 'iife',
  minify: true, legalComments: 'inline', outfile: 'dist/studio.js'
}
if (process.argv.includes('--serve')) {
  const ctx = await context(config)
  await ctx.watch()
  const { port } = await ctx.serve({ servedir: 'dist', host: '127.0.0.1', port: 5173 })
  console.log('Self.os http://127.0.0.1:' + port)
} else {
  await build(config)
}
