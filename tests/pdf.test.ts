import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { validateBill } from '../src/parser.ts'
import { readPdf } from '../src/pdf.ts'
import { makePdf } from './helpers/pdf.ts'

// PDF.js creates an identity matrix at module load. No canvas is used to read text.
if (!('DOMMatrix' in globalThis)) Object.defineProperty(globalThis, 'DOMMatrix', { value: class {} })

const text = `Suministro Nº 01234
Factura A Nº 0001-00012345
FECHA DE EMISIÓN:\t29/02/2024
PERÍODO 01/24
CANT. DÍAS 60
Consumo Total: 1.000 kWh
Cuota de servicio:\t$***10,00
Primeros 1.000 kWh (1,55 $/kWh)\t$***1.550,00\fImporte Básico:\t$***1.560,00
IVA 21%\t$***327,60
TOTAL A PAGAR\t$***1.887,60`

const file = (source: string, name = 'prueba.pdf') => new File([makePdf(source)], name, { type: 'application/pdf' })
const read = (pdf: File) => readPdf(pdf, new AbortController().signal)

test('lee con PDF.js un PDF multipágina con columnas separadas y acentos', async () => {
  const bill = await read(file(text))
  assert.equal(bill.filename, 'prueba.pdf')
  assert.equal(bill.id, createHash('sha256').update(makePdf(text)).digest('hex'))
  assert.equal(bill.account, '01234')
  assert.equal(bill.invoice, '0001-00012345')
  assert.equal(bill.issued, '2024-02-29')
  assert.equal(bill.period, '2024-1')
  assert.equal(bill.kwh, 1000)
  assert.equal(bill.total, 188760)
  assert.deepEqual(validateBill(bill), { status: 'verified', issues: [] })
})

test('separa la columna del medidor del detalle de facturación y sus importes', async () => {
  const bill = await read(file(`FECHA DE EMISION:\t03/04/2025
PERIODO 02/25\tDetalle de Facturación\tImporte
CANT. DIAS 60\tCuota de servicio:\t$***10,00
Información de Medición\tPrimeros 90 kWh (1,0000 $/kWh)\t$***90,00
Medidor\tImporte Básico:\t$***100,00
Consumo Total: 90 kWh\tCuota de Alumbrado Público (C.A.P.)\t$***10,00
Lectura actual\tCONSUMIDOR FINAL
Evolución de Consumos kWh\t(21,00% sobre básico más C.A.P)\t$***23,10
Período de Consumo\tTOTAL\t$***133,10
\tVencimiento con Recargo Cuota 1
\tFecha: 09/05/2025 Importe Total:\t$***67,00
\tIVA CONSUMIDOR FINAL S/Recargo\t$***0,08
\tVencimiento con Recargo Cuota 2
\tFecha: 09/06/2025 Importe Total:\t$***67,00`))
  assert.equal(bill.total, 13310)
  assert.deepEqual(bill.taxes, { 'C.A.P.': 1000, 'IVA 21%': 2310 })
  assert.deepEqual(validateBill(bill), { status: 'verified', issues: [] })
})

test('el identificador depende de los bytes incluso al cambiar el nombre', async () => {
  const first = await read(file(text))
  const renamed = await read(file(text, 'otro.pdf'))
  const changed = await read(file(text.replace('TOTAL A PAGAR', 'ILEGIBLE')))
  assert.equal(first.id, renamed.id)
  assert.notEqual(first.id, changed.id)
  assert.equal(changed.total, null)
  assert.equal(changed.kwh, 1000)
  assert.equal(validateBill(changed).status, 'invalid')
})

test('distingue un archivo dañado y un PDF sin texto seleccionable', async () => {
  await assert.rejects(read(new File(['sin cabecera'], 'dañado.pdf')), /No se pudo leer el PDF/)
  await assert.rejects(read(file('')), /texto seleccionable/)
})

test('respeta la cancelación inicial y mientras se leen los bytes', async () => {
  const controller = new AbortController()
  const pending = readPdf(file(text), controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(readPdf(file(text), controller.signal), { name: 'AbortError' })
})
