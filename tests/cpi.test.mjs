import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { updateCpi } from '../scripts/update-cpi.mjs'

const stored = { '2021-01': 401.5071, '2021-02': 415.8595 }
const history = [['2021-01-01', 401.5071], ['2021-02-01', 415.8595]]
const march = ['2021-03-01', 435.8657]
const indec = 'https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv'
const api = 'https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&limit=1000&sort=asc'
const deployed = 'https://example.org/epetacular/cpi.json'
const unavailable = () => new Response('', { status: 503 })

function csv(data, extra = []) {
  const rows = data.map(([date, value]) =>
    `0;NIVEL GENERAL;Nivel general y divisiones COICOP;${date.slice(0, 7).replace('-', '')};${String(value).replace('.', ',')};3,5;47,5;Nacional`)
  return new Response([
    'Codigo;Descripcion;Clasificador;Periodo;Indice_IPC;v_m_IPC;v_i_a_IPC;Region',
    ...extra, ...rows, '',
  ].join('\r\n'))
}

function published(data) {
  const meta = [{ frequency: 'month' }, { field: { id: '148.3_INIVELNAL_DICI_M_26' } }]
  return { meta, count: data.length, data }
}

async function fixture(t, index = stored) {
  const dir = await mkdtemp(join(tmpdir(), 'epetacular-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'cpi.json')
  await writeFile(path, JSON.stringify(index))
  return { path, currentMonth: '2021-05', dir }
}

test('the bundled CPI series keeps INDEC precision even when the backup is behind', async t => {
  const index = JSON.parse(await readFile(new URL('../public/cpi.json', import.meta.url), 'utf8'))
  assert.equal(index['2021-01'], 401.5071)
  assert.equal(index['2024-05'], 6073.717)
  assert.equal(index['2026-08'], 12276.766)
  assert.equal(index['2026-10'], 12785.9321)
  assert.equal(index['2026-11'], 12980.678)
  const source = { ...index, '2024-05': 6073.7165, '2024-06': 6351.7145 }
  const data = Object.entries(source).filter(([month]) => month <= '2026-10').map(([month, value]) => [month + '-01', value])
  const options = await fixture(t, index)
  const request = url => url === indec ? unavailable() : Response.json(published(data))
  const last = await updateCpi({ ...options, request, currentMonth: '2100-01' })
  assert.equal(last, Object.keys(index).at(-1))
  assert.equal(await readFile(options.path, 'utf8'), JSON.stringify(index))
})

test('reads only the national general index from INDEC and appends months in order without calling the backup', async t => {
  const options = await fixture(t)
  const data = [['2020-12-01', 385.8826], ...history, ['2021-04-01', 453.6503], march]
  const calls = []
  const request = (url, { headers }) => {
    calls.push(url)
    const accept = new Headers(headers).get('Accept') ?? '*/*'
    if (!accept.includes('*/*') && !accept.includes('application/octet-stream')) {
      return new Response(null, { status: 406 })
    }
    return csv(data, [
      '0;NIVEL GENERAL;Nivel general y divisiones COICOP;202103;444,42;1,1;20;Pampeana',
      '01;Alimentos y bebidas no alcohólicas;Nivel general y divisiones COICOP;202103;450,75;3;20;Nacional',
    ])
  }
  assert.equal(await updateCpi({ ...options, request }), '2021-04')
  assert.deepEqual(calls, [indec])
  assert.deepEqual(JSON.parse(await readFile(options.path, 'utf8')), {
    ...stored, '2021-03': 435.8657, '2021-04': 453.6503,
  })
  assert.deepEqual(await readdir(options.dir), ['cpi.json'])
})

test('the backup only appends months and INDEC restores its own precision when it returns', async t => {
  const options = await fixture(t)
  const calls = []
  const request = url => {
    calls.push(url)
    if (url === indec) return unavailable()
    return Response.json(published([...history, march]))
  }
  assert.equal(await updateCpi({ ...options, request }), '2021-03')
  assert.deepEqual(calls, [indec, api])
  assert.deepEqual(JSON.parse(await readFile(options.path, 'utf8')), { ...stored, '2021-03': 435.8657 })

  const restored = () => csv([...history, ['2021-03-01', 435.866]])
  assert.equal(await updateCpi({ ...options, request: restored }), '2021-03')
  assert.deepEqual(JSON.parse(await readFile(options.path, 'utf8')), { ...stored, '2021-03': 435.866 })
})

test('invalid or outdated INDEC data falls back to a validated API response', async t => {
  t.mock.method(console, 'warn', () => {})
  for (const response of [
    new Response('<html>error</html>'), csv([]), csv([history[0]]),
    csv([history[0], march]), csv([...history, march, march]), csv([...history, ['2021-03-01', 'NA']]),
    csv([...history, ['2021-03-01', -1]]), csv([...history, ['2021-03-01', 0]]),
    csv([history[0], ['2021-02-01', 400], march]), csv(history, ['0;NIVEL GENERAL;truncated']),
    csv([...history, march, ['2021-04-01', 453], ['2021-05-01', 468]]),
  ]) {
    const options = await fixture(t)
    const calls = []
    const request = url => {
      calls.push(url)
      return url === indec ? response : Response.json(published([...history, march]))
    }
    assert.equal(await updateCpi({ ...options, request }), '2021-03')
    assert.deepEqual(calls, [indec, api])
    assert.deepEqual(JSON.parse(await readFile(options.path, 'utf8')), { ...stored, '2021-03': march[1] })
  }
})

test('a repeated update leaves the file byte-for-byte unchanged', async t => {
  const options = await fixture(t)
  const request = () => csv(history)
  assert.equal(await updateCpi({ ...options, request }), '2021-02')
  assert.equal(await readFile(options.path, 'utf8'), JSON.stringify(stored))
})

test('strict updates reject failures or invalid data without replacing the snapshot', async t => {
  t.mock.method(console, 'warn', () => {})
  const options = await fixture(t)
  const failures = [
    unavailable(), new Response('<html>error</html>'), Response.json(null),
    Response.json({ ...published(history), count: 4 }),
    Response.json({ ...published(history), meta: [] }),
    ...[
      [], [history[1], march], [...history, march, march],
      [history[0], ['2021-02-01', 401.51], march],
      [...history, ['2021-04-01', 453]], [...history, ['2021-03-15', 435]],
      [...history, march, ['2021-04-01', 453], ['2021-05-01', 468]],
      ...[null, '435', -1, 0].map(value => [...history, ['2021-03-01', value]]),
    ].map(data => Response.json(published(data))),
  ]
  for (const failure of failures) {
    await assert.rejects(updateCpi({ ...options, request: url => url === indec ? unavailable() : failure }))
    assert.equal(await readFile(options.path, 'utf8'), JSON.stringify(stored))
  }
})

test('never replaces incomplete local history silently', async t => {
  const options = await fixture(t, { '2021-02': 415.8595 })
  const request = () => csv([...history, march])
  await assert.rejects(updateCpi({ ...options, request }), /2021-01/)
})

test('a deployment retains newer published months when both sources fail or lag', async t => {
  const previous = { ...stored, '2021-03': march[1] }
  for (const response of [unavailable(), Response.json(published(history))]) {
    const options = await fixture(t)
    const request = url => url === deployed ? Response.json(previous) : url === indec ? csv(history) : response
    assert.equal(await updateCpi({ ...options, deployed, request }), '2021-03')
    assert.deepEqual(JSON.parse(await readFile(options.path, 'utf8')), previous)
  }
})

test('a first deployment can use bundled data, but all sources failing blocks an existing deployment', async t => {
  const options = await fixture(t)
  const request = url => url === deployed ? new Response('', { status: 404 }) : unavailable()
  assert.equal(await updateCpi({ ...options, deployed, request }), '2021-02')
  await assert.rejects(updateCpi({ ...options, deployed, request: unavailable }), /503/)
  const invalid = url => url === deployed ? Response.json({ ...stored, '2021-04': 453 }) : unavailable()
  await assert.rejects(updateCpi({ ...options, deployed, request: invalid }), /503/)
  assert.equal(await readFile(options.path, 'utf8'), JSON.stringify(stored))
})
