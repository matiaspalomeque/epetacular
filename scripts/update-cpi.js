#!/usr/bin/env node
// Usage: node scripts/update-cpi.js

import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const CPI_FILE = fileURLToPath(new URL("../js/cpi.js", import.meta.url));
const INDEC_URL = "https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv";
const SERIES = "148.3_INIVELNAL_DICI_M_26";
const API_URL = `https://apis.datos.gob.ar/series/api/series/?ids=${SERIES}&limit=1000&sort=asc`;

function validate(index, currentMonth) {
  const months = Object.keys(index).sort();
  if (!months.length) throw new Error("Serie de IPC vacía");

  for (const [i, month] of months.entries()) {
    const expected = new Date(Date.UTC(2021, i, 1)).toISOString().slice(0, 7);
    if (month !== expected || month >= currentMonth) {
      throw new Error(`Mes de IPC inválido: ${month}. Se esperaba ${expected} y el mes debe haber terminado.`);
    }
    if (!Number.isFinite(index[month]) || index[month] <= 0) {
      throw new Error(`IPC inválido para ${month}`);
    }
  }
  return months.at(-1);
}

function addMonth(index, month, value) {
  if (Object.hasOwn(index, month)) throw new Error(`IPC duplicado para ${month}`);
  index[month] = value;
}

function parseLocal(entries) {
  const index = {};
  for (const line of entries.trim().split(/\r?\n/)) {
    const match = line.trim().match(/^['"](\d{2})\/(\d{4})['"]:\s*(\d+(?:\.\d+)?),?$/);
    if (!match) throw new Error("Entrada de CPI_INDEX inválida");
    addMonth(index, `${match[2]}-${match[1]}`, Number(match[3]));
  }
  return index;
}

function parseIndec(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (header !== "Codigo;Descripcion;Clasificador;Periodo;Indice_IPC;v_m_IPC;v_i_a_IPC;Region") {
    throw new Error("Encabezado de la serie del INDEC inválido");
  }
  const index = {};
  for (const row of rows) {
    const fields = row.split(";");
    if (fields.length !== 8) throw new Error("Fila del INDEC incompleta");
    const [code, description, , period, value, , , region] = fields;
    if (code !== "0" || region !== "Nacional") continue;
    if (description !== "NIVEL GENERAL" || !/^\d{4}(0[1-9]|1[0-2])$/.test(period) || !/^\d+(,\d+)?$/.test(value)) {
      throw new Error(`Fila del IPC nacional inválida para ${period}`);
    }
    if (period >= "202101") {
      addMonth(index, period.slice(0, 4) + "-" + period.slice(4), Number(value.replace(",", ".")));
    }
  }
  return index;
}

function parseApi(response) {
  if (response?.meta?.[1]?.field?.id !== SERIES || !Array.isArray(response.data) ||
      response.count !== response.data.length) {
    throw new Error("Serie de datos.gob.ar incorrecta o incompleta");
  }
  const index = {};
  for (const row of response.data) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" ||
        !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(row[0])) {
      throw new Error("Fila de IPC inválida");
    }
    const month = row[0].slice(0, 7);
    if (month >= "2021-01") addMonth(index, month, row[1]);
  }
  return index;
}

function checkHistory(local, published) {
  // INDEC rounds some indices to three decimals where datos.gob.ar reports four.
  const round = value => Math.round(value * 1000) / 1000;
  for (const [month, value] of Object.entries(local)) {
    const other = published[month];
    if (other !== undefined && value !== other && round(value) !== other && round(other) !== value) {
      throw new Error(`El IPC de ${month} difiere entre el archivo (${value}) y la fuente (${other})`);
    }
  }
}

async function download(request, url) {
  const response = await request(url, {
    // INDEC serves the CSV as application/octet-stream and rejects a CSV-only Accept header.
    headers: url === INDEC_URL ? undefined : { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} de ${url}`);
  return response;
}

async function refresh(request, local, latest, currentMonth) {
  try {
    const response = await download(request, INDEC_URL);
    const official = parseIndec(new TextDecoder("latin1").decode(await response.arrayBuffer()));
    const last = validate(official, currentMonth);
    if (last < latest) throw new Error(`El CSV solo llega hasta ${last}`);
    checkHistory(local, official);
    return official;
  } catch (error) {
    console.warn(`No se pudo usar el CSV del INDEC (${error.message}). Se consulta datos.gob.ar.`);
  }
  const response = await download(request, API_URL);
  const backup = parseApi(await response.json());
  const last = validate(backup, currentMonth);
  checkHistory(local, backup);
  if (last < latest) console.warn(`datos.gob.ar llega hasta ${last}. Se conserva el IPC hasta ${latest}.`);
  return { ...backup, ...local };
}

export async function updateCpi({
  path = CPI_FILE, request = fetch, currentMonth = new Date().toISOString().slice(0, 7),
} = {}) {
  const source = await readFile(path, "utf8");
  const entries = source.match(/^export const CPI_INDEX = \{\r?\n([\s\S]+?)\r?\n\};/m)?.[1];
  if (!entries) throw new Error("No se encontró CPI_INDEX en js/cpi.js");
  const local = parseLocal(entries);
  const latest = validate(local, currentMonth);
  const index = await refresh(request, local, latest, currentMonth);
  const months = Object.keys(index).sort();

  if (months.some(month => index[month] !== local[month])) {
    const lines = months.map(month => `  '${month.slice(5)}/${month.slice(0, 4)}': ${index[month]},`);
    const temp = `${path}.${process.pid}.tmp`;
    try {
      await writeFile(temp, source.replace(entries, lines.join("\n")), { flag: "wx" });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
  }
  return months.at(-1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log("IPC disponible hasta", await updateCpi());
  } catch (error) {
    console.error(`No se pudo actualizar el IPC: ${error.cause?.message ?? error.message}`);
    process.exitCode = 1;
  }
}
