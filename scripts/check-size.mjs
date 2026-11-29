/**
 * The size budget. Run after `npm run build`.
 *
 * Fails if what every first visit downloads (the page's scripts and styles,
 * gzipped) grows past its limit — that is what slow connections feel. Big
 * images and models only warn, because some are the product itself, but they
 * are listed so a 3 MB picture never slips in unnoticed.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const dist = path.resolve(import.meta.dirname, '../dist')
const FIRST_LOAD_JS_KB = 200
const FIRST_LOAD_CSS_KB = 45
const BIG_ASSET_KB = 600

const html = readFileSync(path.join(dist, 'index.html'), 'utf8')
const files = [...new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]))]
const gz = (file) => gzipSync(readFileSync(path.join(dist, file))).length / 1024
const sum = (ext) => files.filter((f) => f.endsWith(ext)).reduce((total, f) => total + gz(f), 0)

const js = sum('.js')
const css = sum('.css')
console.log(`first load  scripts ${js.toFixed(0)} KB (limit ${FIRST_LOAD_JS_KB})   styles ${css.toFixed(0)} KB (limit ${FIRST_LOAD_CSS_KB})   gzipped`)

const big = []
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(png|jpe?g|glb|mp4)$/i.test(name) && statSync(full).size / 1024 > BIG_ASSET_KB) {
      big.push([path.relative(dist, full), Math.round(statSync(full).size / 1024)])
    }
  }
}
walk(path.join(dist, 'assets'))
if (big.length) {
  console.log(`\nover ${BIG_ASSET_KB} KB — compress or lazy-load before adding more:`)
  for (const [file, kb] of big.sort((a, b) => b[1] - a[1])) console.log(`  ${String(kb).padStart(6)} KB  ${file}`)
}

if (js > FIRST_LOAD_JS_KB || css > FIRST_LOAD_CSS_KB) {
  console.error('\nFirst-load budget exceeded.')
  process.exit(1)
}
