import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CPI_INDEX, getLatestCpiKey } from "../js/cpi.js";
import { updateCpi } from "../scripts/update-cpi.js";

const indec = "https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv";
const history = [["2021-01-01", 401.5071], ["2021-02-01", 415.8595]];
const march = ["2021-03-01", 435.8657];

function csv(data, extra = []) {
  const rows = data.map(([date, value]) =>
    `0;NIVEL GENERAL;Nivel general y divisiones COICOP;${date.slice(0, 7).replace("-", "")};${String(value).replace(".", ",")};3,5;47,5;Nacional`);
  return new Response([
    "Codigo;Descripcion;Clasificador;Periodo;Indice_IPC;v_m_IPC;v_i_a_IPC;Region",
    ...extra, ...rows, "",
  ].join("\r\n"));
}

function backup(data) {
  const meta = [{ frequency: "month" }, { field: { id: "148.3_INIVELNAL_DICI_M_26" } }];
  return Response.json({ meta, count: data.length, data });
}

function moduleText(data) {
  const rows = data.map(([date, value]) => `  '${date.slice(5, 7)}/${date.slice(0, 4)}': ${value},`);
  return `export const CPI_INDEX = {\n${rows.join("\n")}\n};\n\nexport const latest = Object.keys(CPI_INDEX).at(-1);\n`;
}

async function fixture(t, data = history) {
  const dir = await mkdtemp(join(tmpdir(), "epetacular-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "cpi.js");
  await writeFile(path, moduleText(data));
  return { path, currentMonth: "2021-05", dir };
}

test("the dashboard keeps the MM/YYYY keys and the official INDEC values", () => {
  assert.equal(CPI_INDEX["01/2021"], 401.5071);
  assert.equal(CPI_INDEX["05/2024"], 6073.717);
  assert.equal(CPI_INDEX["10/2026"], 12785.9321);
  assert.equal(CPI_INDEX["11/2026"], 12980.678);
  const keys = Object.keys(CPI_INDEX);
  for (const [i, key] of keys.entries()) {
    const date = new Date(Date.UTC(2021, i, 1)).toISOString();
    assert.equal(key, date.slice(5, 7) + "/" + date.slice(0, 4));
  }
  assert.equal(getLatestCpiKey(), keys.at(-1));
});

test("uses only the national general index, preserves the module and avoids the backup", async t => {
  const options = await fixture(t);
  const april = ["2021-04-01", 453.6503];
  const calls = [];
  const request = (url, { headers }) => {
    calls.push(url);
    const accept = new Headers(headers).get("Accept") ?? "*/*";
    if (!accept.includes("*/*") && !accept.includes("application/octet-stream")) {
      return new Response(null, { status: 406 });
    }
    return csv([["2020-12-01", 385.8826], ...history, april, march], [
      "0;NIVEL GENERAL;Nivel general y divisiones COICOP;202103;444,42;1,1;20;Pampeana",
      "01;Alimentos y bebidas no alcohólicas;Nivel general y divisiones COICOP;202103;450,75;3;20;Nacional",
    ]);
  };
  assert.equal(await updateCpi({ ...options, request }), "2021-04");
  assert.deepEqual(calls, [indec]);
  assert.equal(await readFile(options.path, "utf8"), moduleText([...history, march, april]));
  assert.deepEqual(await readdir(options.dir), ["cpi.js"]);
});

test("the backup only appends months and INDEC restores its precision even without a new month", async t => {
  const options = await fixture(t);
  const request = url => {
    if (url === indec) return new Response(null, { status: 503 });
    assert.equal(new URL(url).hostname, "apis.datos.gob.ar");
    return backup([...history, march]);
  };
  assert.equal(await updateCpi({ ...options, request }), "2021-03");
  assert.equal(await readFile(options.path, "utf8"), moduleText([...history, march]));

  const restored = [...history, ["2021-03-01", 435.866]];
  await updateCpi({ ...options, request: () => csv(restored) });
  assert.equal(await readFile(options.path, "utf8"), moduleText(restored));
  await updateCpi({ ...options, request });
  assert.equal(await readFile(options.path, "utf8"), moduleText(restored));
});

test("an outdated backup cannot remove newer months", async t => {
  const options = await fixture(t, [...history, march]);
  const request = url => url === indec ? csv(history) : backup(history);
  assert.equal(await updateCpi({ ...options, request }), "2021-03");
  assert.equal(await readFile(options.path, "utf8"), moduleText([...history, march]));
});

test("malformed, incomplete or inconsistent sources leave the file untouched", async t => {
  t.mock.method(console, "warn", () => {});
  const options = await fixture(t);
  for (const data of [
    [], [history[1], march], [...history, march, march], [history[0], ["2021-02-01", 400], march],
    [...history, ["2021-04-01", 453]], [...history, march, ["2021-04-01", 453], ["2021-05-01", 468]],
    ...[null, -1, 0].map(value => [...history, ["2021-03-01", value]]),
  ]) {
    const request = url => url === indec ? csv(data) : backup(data);
    await assert.rejects(updateCpi({ ...options, request }));
    assert.equal(await readFile(options.path, "utf8"), moduleText(history));
  }
  const request = url => url === indec ? new Response("<html>error</html>") : Response.json({ data: history });
  await assert.rejects(updateCpi({ ...options, request }), /datos.gob.ar/);
  assert.equal(await readFile(options.path, "utf8"), moduleText(history));
});

test("invalid local history blocks the update before downloading", async t => {
  const options = await fixture(t, [history[1]]);
  const request = () => assert.fail("unexpected request");
  await assert.rejects(updateCpi({ ...options, request }), /2021-01/);
});
