/**
 * Inline src/style.css into the hand-written browser bundle.
 *
 * The client half ships as a dependency-free `__ModuleLoader__` factory, so it
 * cannot `import` its stylesheet. This script is the whole build: read the two
 * sources, splice the stylesheet in as a JSON string, write client/client.js.
 *
 * Usage: node tools/build.mjs [--check]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = path.join(ROOT, 'src/app.js')
const CSS = path.join(ROOT, 'src/style.css')
const OUT = path.join(ROOT, 'client/client.js')

const app = fs.readFileSync(APP, 'utf8')
const css = fs.readFileSync(CSS, 'utf8')
const placeholder = '__WX_CSS__'
if (!app.includes(placeholder)) throw new Error(`placeholder ${placeholder} missing from src/app.js`)
const output = app.replace(placeholder, JSON.stringify(css))
const check = process.argv.includes('--check')
if (check) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''
  if (current !== output) {
    console.error('client/client.js is stale; run: node tools/build.mjs')
    process.exit(1)
  }
  console.log('client/client.js is up to date')
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, output)
  console.log(`built client/client.js (${output.length} bytes)`)
}
