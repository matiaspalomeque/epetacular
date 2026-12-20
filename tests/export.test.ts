import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import { toCsv, toXlsx } from '../src/export.ts'
import type { Bill } from '../src/model.ts'

const bill: Bill = {
  id: 'hash-privado', filename: 'privado.pdf', account: '001234', period: '2025-2',
  invoice: '0001-00001234', issued: '2025-04-01', days: 60, kwh: 150, total: 12150,
  fixed: 1500, base: 10000, taxes: { 'IVA 21%': 2100 },
  tiers: [{ name: 'Primeros', kwh: 150, rate: 0.566667, amount: 8500 }], notes: [],
}

test('CSV conserva los importes ya ajustados, las tarifas y el formato argentino', () => {
  const csv = toCsv([{ ...bill, estimatedByEpe: true }], '2025-10')
  assert.ok(csv.startsWith('\uFEFFCuenta;Período;Factura;Emisión;'))
  const [header, row] = csv.split('\r\n')
  assert.ok(header.endsWith('IVA 21% (ARS);Tarifa impresa Primeros (ARS/kWh);Tarifa efectiva Primeros (ARS/kWh);Valores'))
  assert.equal(row, '001234;2025-2;0001-00001234;2025-04-01;60;150;Sí;2,5;121,5;0,81;100;15;85;21;0,5;21;0,566667;0,5666666666666667;Ajustados por IPC a 2025-10')
  assert.doesNotMatch(csv, /privado/)
})

test('distingue datos faltantes y ceros y alinea conceptos entre facturas', () => {
  const partial = { ...bill, days: null, kwh: 0, total: 0, base: null, fixed: null, taxes: {}, tiers: [] }
  const [header, first, second, third] = toCsv([partial, bill, { ...bill, taxes: { CAP: 0 } }]).split('\r\n')
  assert.match(header, /IVA 21% \(ARS\);CAP \(ARS\)/)
  assert.deepEqual(first.split(';').slice(4), ['', '0', '', '', '0', '', '', '', '', '', '', '', '', '', '', 'Nominales'])
  assert.ok(second.endsWith(';21;;0,566667;0,5666666666666667;Nominales'))
  assert.ok(third.endsWith(';;0;0,566667;0,5666666666666667;Nominales'))
})

test('exporta tarifas impresas, efectivas y bonificaciones separadas de los impuestos', () => {
  const data = [bill, { ...bill, discounts: { Bonificación: -1234 },
    tiers: [{ name: 'Primeros', rate: 2.5, amount: 30000, kwh: 150 }] }]
  const [header, first, second] = toCsv(data).split('\r\n')
  assert.ok(header.endsWith('Tarifa efectiva Primeros (ARS/kWh);Bonificación (ARS);Valores'))
  assert.ok(first.endsWith(';;Nominales'))
  assert.ok(second.endsWith(';2,5;2;-12,34;Nominales'))
  const sheet = strFromU8(unzipSync(toXlsx(data))['xl/worksheets/sheet1.xml'])
  assert.ok(sheet.includes('<c r="Q3"><v>2.5</v></c><c r="R3"><v>2</v></c><c r="S3"><v>-12.34</v></c>'))
  assert.doesNotMatch(sheet, /r="S2"/)
})

test('CSV y XLSX distinguen el consumo estimado por EPE de un dato sin informar', () => {
  const bills = [{ ...bill, estimatedByEpe: true }, { ...bill, estimatedByEpe: false }, bill]
  const column = toCsv(bills).split('\r\n').map(row => row.split(';')[6])
  assert.deepEqual(column, ['Consumo estimado por EPE', 'Sí', 'No', ''])

  const sheet = strFromU8(unzipSync(toXlsx(bills))['xl/worksheets/sheet1.xml'])
  assert.match(sheet, /<c r="G1" t="inlineStr"><is><t [^>]+>Consumo estimado por EPE<\/t>/)
  assert.match(sheet, /<c r="G2" t="inlineStr"><is><t [^>]+>Sí<\/t>/)
  assert.match(sheet, /<c r="G3" t="inlineStr"><is><t [^>]+>No<\/t>/)
  assert.doesNotMatch(sheet, /r="G4"/)
  assert.ok(sheet.includes('<c r="F2"><v>150</v></c>'))
  assert.ok(sheet.includes('<c r="H4"><v>2.5</v></c>'))
})

test('CSV escapa comillas y separadores, y neutraliza fórmulas sin alterar montos negativos', () => {
  const csv = toCsv([{ ...bill, account: '\t=1+1', invoice: 'A;"B"\nC', taxes: { '@IVA': -10 } }])
  assert.ok(csv.includes(";'@IVA (ARS);"))
  assert.ok(csv.includes(`'\t=1+1;2025-2;"A;""B""\nC";`))
  assert.ok(csv.includes(';-0,1;'))
})

test('XLSX incluye una hoja con números, identificadores de texto y celdas ausentes', () => {
  const files = unzipSync(toXlsx([bill, { ...bill, total: null, account: '=1<&\x00', kwh: 0 }]))
  assert.match(strFromU8(files['[Content_Types].xml']), /spreadsheetml.sheet.main\+xml/)
  assert.match(strFromU8(files['xl/_rels/workbook.xml.rels']), /worksheets\/sheet1.xml/)
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml'])
  assert.match(sheet, /<c r="A2" t="inlineStr">.*>001234<\/t>/)
  assert.ok(sheet.includes('<c r="I2"><v>121.5</v></c>'))
  assert.ok(sheet.includes('<c r="Q2"><v>0.566667</v></c>'))
  assert.ok(sheet.includes('<c r="F3"><v>0</v></c>'))
  assert.ok(sheet.includes('=1&lt;&amp;</t>'))
  assert.doesNotMatch(sheet, /r="[IJ]3"|<f>|privado|Infinity|NaN/)
})
