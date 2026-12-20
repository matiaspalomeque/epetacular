import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, mergeBills, snapshot } from '../src/library.ts'
import { example } from '../src/demo.ts'
import { analyze, compare, simulate } from '../src/analytics.ts'

const invoice = example.at(-1)!
test('renombrar un PDF o descargar otra copia no duplica el consumo', () => {
  const copy = { ...invoice, id: 'copy', filename: 'otra.pdf' }
  assert.equal(mergeBills([invoice], [copy]).skipped.length, 1)
  assert.equal(mergeBills([invoice], [{ ...invoice, filename: 'otra.pdf' }]).bills.length, 1)
  assert.equal(mergeBills([invoice], [{ ...copy, account: 'Otro' }]).bills.length, 2)
  assert.equal(mergeBills([invoice], [{ ...copy, invoice: '' }]).bills.length, 1)
  const reprinted = { ...copy, tiers: copy.tiers.map(t => ({ ...t, rateDecimals: 4 })) }
  assert.equal(mergeBills([invoice], [reprinted]).skipped.length, 1)
  reprinted.tiers[0]!.rate += 1
  assert.equal(mergeBills([invoice], [reprinted]).bills.length, 2)
})
test('una refacturación queda fuera hasta resolver el conflicto y quitarla recalcula el total', () => {
  const conflict = { ...invoice, id: 'ref', invoice: 'otra', total: 50 }
  const entries = classify([invoice, conflict])
  assert.ok(entries.every(e => !e.included && e.status === 'review'))
  const valid = classify([invoice]).filter(e => e.included).map(e => e.bill)
  assert.equal(analyze(valid, {}).total, invoice.total)
})
test('el historial no guarda el nombre del archivo original', () => {
  assert.equal(snapshot([invoice])[0]!.filename.includes('.pdf'), false)
  assert.ok(invoice.filename.endsWith('.pdf'))
})
test('el ejemplo está conciliado y permite comparar y simular', () => {
  assert.ok(classify(example).every(entry => entry.status === 'verified'))
  const { rows } = analyze(example, {})
  assert.ok(compare(rows, rows.at(-1)!, 'year').previous)
  assert.ok(simulate(invoice, 100).ok)
})
test('conserva facturas con número parcial o corregidas y señala las incompatibles', () => {
  const changed = { ...invoice, id: 'x', total: invoice.total! + 100 }
  const { bills, skipped } = mergeBills([invoice], [changed])
  assert.deepEqual(skipped, [])
  assert.ok(classify(bills).every(e => !e.included))
  const otherPeriod = { ...invoice, id: 'u', period: '2026-3', issued: '2026-06-10' }
  assert.equal(mergeBills([invoice], [otherPeriod]).bills.length, 2)
})
