import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../public/cpi.json', import.meta.url))
const indec = 'https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv'
const series = '148.3_INIVELNAL_DICI_M_26' // IPC nacional, nivel general, diciembre 2016 = 100
const api = `https://apis.datos.gob.ar/series/api/series/?ids=${series}&limit=1000&sort=asc`

function validate(index, currentMonth) {
  if (!index || typeof index !== 'object' || !Object.keys(index).length) {
    throw new Error('Serie de IPC vacía o inválida')
  }
  const months = Object.keys(index).sort()
  for (const [i, month] of months.entries()) {
    const expected = new Date(Date.UTC(2021, i, 1)).toISOString().slice(0, 7)
    if (month !== expected || month >= currentMonth) {
      throw new Error(`Mes de IPC inválido: ${month}. Se esperaba ${expected} y el mes debe haber terminado.`)
    }
    if (!Number.isFinite(index[month]) || index[month] <= 0) {
      throw new Error(`IPC inválido para ${month}`)
    }
  }
  return months.at(-1)
}

function addMonth(index, month, value) {
  if (month < '2021-01') return
  if (Object.hasOwn(index, month)) throw new Error(`IPC duplicado para ${month}`)
  index[month] = value
}

function parseIndec(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/)
  if (header !== 'Codigo;Descripcion;Clasificador;Periodo;Indice_IPC;v_m_IPC;v_i_a_IPC;Region') {
    throw new Error('Encabezado de la serie del INDEC inválido')
  }
  const index = {}
  for (const row of rows) {
    const fields = row.split(';')
    if (fields.length !== 8) throw new Error('Fila del INDEC incompleta')
    const [code, description, , period, value, , , region] = fields
    if (code !== '0' || region !== 'Nacional') continue
    if (description !== 'NIVEL GENERAL' || !/^\d{4}(0[1-9]|1[0-2])$/.test(period) || !/^\d+(,\d+)?$/.test(value)) {
      throw new Error(`Fila del IPC nacional inválida para ${period}`)
    }
    addMonth(index, period.slice(0, 4) + '-' + period.slice(4), Number(value.replace(',', '.')))
  }
  return index
}

function parseApi(response) {
  if (response?.meta?.[1]?.field?.id !== series || !Array.isArray(response.data) ||
      response.count !== response.data.length) {
    throw new Error('Serie de datos.gob.ar incorrecta o incompleta')
  }
  const published = {}
  for (const row of response.data) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(row[0])) {
      throw new Error('Fila de IPC inválida')
    }
    addMonth(published, row[0].slice(0, 7), row[1])
  }
  return published
}

function checkHistory(snapshot, published) {
  // INDEC rounds some indices to three decimals where datos.gob.ar reports four.
  const round = value => Math.round(value * 1000) / 1000
  for (const [month, value] of Object.entries(snapshot)) {
    const other = published[month]
    if (other !== undefined && value !== other && round(value) !== other && round(other) !== value) {
      throw new Error(`El IPC histórico de ${month} difiere entre el archivo (${value}) y la fuente (${other})`)
    }
  }
}

async function download(request, url, allowMissing = false) {
  const response = await request(url, {
    // INDEC serves the CSV as application/octet-stream and rejects a CSV-only Accept header.
    headers: url === indec ? undefined : { Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
    cache: 'no-store',
  })
  if (allowMissing && response.status === 404) return undefined
  if (!response.ok) throw new Error(`HTTP ${response.status} de ${url}`)
  return url === indec ? new TextDecoder('latin1').decode(await response.arrayBuffer()) : response.json()
}

async function refresh(request, snapshot, latest, currentMonth) {
  try {
    const official = parseIndec(await download(request, indec))
    const last = validate(official, currentMonth)
    if (last < latest) throw new Error(`El CSV solo llega hasta ${last}`)
    checkHistory(snapshot, official)
    return official
  } catch (error) {
    console.warn(`No se pudo usar el CSV del INDEC (${error.message}). Se consulta datos.gob.ar.`)
  }
  const backup = parseApi(await download(request, api))
  const last = validate(backup, currentMonth)
  checkHistory(snapshot, backup)
  if (last < latest) console.warn(`datos.gob.ar llega hasta ${last}. Se conserva el IPC hasta ${latest}.`)
  return { ...backup, ...snapshot }
}

export async function updateCpi({
  path = file, request = fetch, deployed, currentMonth = new Date().toISOString().slice(0, 7),
} = {}) {
  const local = JSON.parse(await readFile(path, 'utf8'))
  let latest = validate(local, currentMonth)
  let snapshot = local
  let fallback = false
  if (deployed) {
    try {
      const previous = await download(request, deployed, true)
      const lastPublished = previous === undefined ? null : validate(previous, currentMonth)
      if (lastPublished && lastPublished > latest) {
        checkHistory(local, previous)
        snapshot = { ...previous, ...local }
        latest = lastPublished
      }
      fallback = true // A 404 means the first deployment, with only the local snapshot.
    } catch (error) {
      console.warn(`No se pudo recuperar el IPC publicado: ${error.message}`)
    }
  }
  try {
    snapshot = await refresh(request, snapshot, latest, currentMonth)
  } catch (error) {
    if (!fallback) throw error
    console.warn(`Se conserva el último IPC válido: ${error.message}`)
  }
  const last = validate(snapshot, currentMonth)
  if (Object.entries(snapshot).some(([month, value]) => value !== local[month])) {
    const sorted = Object.fromEntries(Object.keys(snapshot).sort().map(month => [month, snapshot[month]]))
    const temp = `${path}.${process.pid}.tmp`
    try {
      await writeFile(temp, JSON.stringify(sorted, null, 2) + '\n', { flag: 'wx' })
      await rename(temp, path)
    } finally {
      await rm(temp, { force: true })
    }
  }
  return last
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , option, deployed] = process.argv
  if (process.argv.length !== 2 && (option !== '--deployed' || !deployed || process.argv.length !== 4)) {
    throw new Error('Uso: node scripts/update-cpi.mjs [--deployed URL]')
  }
  try {
    console.log('IPC disponible hasta', await updateCpi({ deployed }))
  } catch (error) {
    console.error(`No se pudo actualizar el IPC: ${error.cause?.message ?? error.message}`)
    process.exitCode = 1
  }
}
