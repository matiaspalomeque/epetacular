import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Generate one immutable, complete app cache per build, including the lazy PDF reader.
const dist = new URL('../dist/', import.meta.url)
const template = await readFile(new URL('./service-worker.js', import.meta.url), 'utf8')
const assets = []
const digest = createHash('sha256').update(template)
for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name === 'sw.js') continue
  const name = relative(fileURLToPath(dist), entry.parentPath + sep + entry.name).split(sep).join('/')
  assets.push(name)
}
for (const name of assets.sort()) digest.update(name).update(await readFile(new URL(name, dist)))
await writeFile(new URL('sw.js', dist), template
  .replace("'__VERSION__'", JSON.stringify(digest.digest('hex').slice(0,16)))
  .replace("'__ASSETS__'", JSON.stringify(assets)))
