import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, compare, simulate } from '../src/analytics.ts'
import type { Bill } from '../src/model.ts'

const bill: Bill = {
  id: 'a', filename: 'ejemplo.pdf', account: '12345', invoice: '0001-00001234',
  issued: '2025-01-15', period: '2024-6', days: 50, kwh: 200, total: 36300,
  fixed: 5000, base: 30000, taxes: { 'IVA 21%': 6300 }, notes: [],
  tiers: [
    { name: 'Primeros', kwh: 100, rate: 1, amount: 10000 },
    { name: 'Segundos', kwh: 100, rate: 1.5, amount: 15000 },
  ],
}
const next = {
  ...bill, id: 'b', issued: '2025-03-01', period: '2025-1', days: 75, kwh: 250, total: 55062,
  fixed: 5500, base: 45500, taxes: { 'IVA 21%': 9555 }, tiers: [],
}
const cpi = { '2025-01': 100, '2025-03': 200 }

test('los kWh faltantes no cuentan como cero y el consumo diario se pondera por días', () => {
  const missing = { ...bill, kwh: null, period: '2024-5', taxes: {} }
  const zero = { ...bill, kwh: 0, period: '2024-4' }
  const a = analyze([next, missing, bill, zero], {})
  assert.equal(a.total, 3 * bill.total! + next.total)
  assert.equal(a.kwh, 450)
  assert.equal(a.avgKwh, 150)
  assert.equal(a.kwhCount, 3)
  assert.equal(a.daily, 450 / 175)
  assert.deepEqual(a.rows.map(r => r.daily), [0, null, 4, 250 / 75])
  assert.deepEqual(a.rows.map(r => r.costPerKwh), [null, null, 181.5, 55062 / 250])
  assert.equal(a.rows[1]!.taxTotal, null)
  assert.equal(analyze([missing], {}).avgKwh, null)
  assert.equal(analyze([missing], {}).kwh, null)
  assert.equal(analyze([{ ...bill, days: 0 }], {}).daily, null)
  assert.equal(analyze([], {}).total, null)
})

test('se usa el IPC del mes de emisión y se ajustan todos los importes sin modificar los originales', () => {
  const a = analyze([next, bill], { ...cpi, '2024-12': 10, '2025-04': 0 }, true)
  assert.equal(a.real, true)
  assert.equal(a.baseMonth, '2025-03')
  assert.equal(a.total, 72600 + next.total)
  const row = a.rows[0]!
  assert.deepEqual([row.total, row.base, row.fixed, row.taxTotal, row.costPerKwh], [72600, 60000, 10000, 12600, 363])
  assert.deepEqual(row.tiers[1], { name: 'Segundos', kwh: 100, rate: 3, amount: 30000 })
  assert.equal(row.kwh, 200)
  assert.equal(row.daily, 4)
  assert.equal(bill.tiers[1]!.rate, 1.5)
  assert.equal(bill.taxes['IVA 21%'], 6300)
})

test('un mes ausente o inválido deja toda la serie en pesos nominales', () => {
  const a = analyze([bill, next], { ...cpi, '2025-03': NaN, '2025-07': 300 }, true)
  assert.equal(a.real, false)
  assert.deepEqual(a.missingCpi, ['2025-03'])
  assert.deepEqual(a.rows.map(row => row.total), [bill.total, next.total])
  assert.equal(a.rows[0]!.tiers[1]!.amount, 15000)
})

test('compara el bimestre exacto, sin saltar huecos ni elegir otra cuenta', () => {
  const yearAgo = { ...bill, period: '2024-1' }
  const { rows, gaps } = analyze([next, yearAgo], {})
  assert.deepEqual(gaps, ['2024-2', '2024-3', '2024-4', '2024-5', '2024-6'])
  const current = rows.at(-1)!
  assert.equal(compare(rows, current, 'year').previous, rows[0])
  const missing = compare(rows, current, 'previous')
  assert.equal(missing.period, '2024-6')
  assert.equal(missing.previous, null)
  assert.equal(missing.delta, null)
  assert.equal(compare(rows, { ...current, account: 'otra' }, 'year').previous, null)
  assert.equal(compare([...rows, rows[0]!], current, 'year').previous, null)
  assert.equal(compare(rows, { ...current, period: '' }, 'year').previous, null)
})

test('ordena períodos desconocidos por emisión sin inventar un período de comparación', () => {
  const { rows } = analyze([next, { ...bill, period: '', issued: '2025-02-01' }, bill], {})
  assert.deepEqual(rows.map(row => row.period), ['2024-6', '', '2025-1'])
})

test('el desglose separa cantidad, costo medio, fijo, impuestos y resto en la misma base', () => {
  for (const real of [false, true]) {
    const { rows } = analyze([next, bill], cpi, real)
    const { parts, delta } = compare(rows, rows[1]!, 'previous')
    assert.deepEqual(parts.map(p => p.amount), real
      ? [12500, -22500, -4500, -3045, 7]
      : [6250, 8750, 500, 3255, 7])
    assert.equal(parts.reduce((n, part) => n + part.amount, 0), delta)
    assert.equal(delta, next.total - bill.total! * (real ? 2 : 1))
  }
})

test('las fracciones de centavo no dejan diferencias y no se atribuye un precio a un consumo desconocido o nulo', () => {
  for (const kwh of [201, null, 0]) {
    const { rows } = analyze([{ ...bill, kwh }, next], cpi)
    const { parts, delta } = compare(rows, rows[1]!, 'previous')
    assert.equal(parts.reduce((n, part) => n + part.amount, 0), delta)
    assert.equal(parts.some(p => p.label === 'Consumo'), kwh === 201)
    assert.ok(parts.every(p => Number.isInteger(p.amount)))
  }
})

test('la referencia de 60 días pondera hasta tres facturas y la alerta compara consumos diarios', () => {
  const history = [1, 2, 3].map(i => ({ ...bill, period: '2025-' + i, days: 50, kwh: 100 }))
  const latest = { ...next, period: '2025-4', kwh: 300, days: 75 }
  assert.equal(analyze([bill], {}).projection, null)
  assert.deepEqual(analyze([...history, { ...latest, kwh: 150 }], {}).insights, [])
  const { projection, insights } = analyze([...history, latest], {})
  assert.equal(projection?.kwh, Math.round(60 * 500 / 175))
  assert.equal(projection?.count, 3)
  assert.match(insights[0]!, /100 % mayor/)
})

test('simula por tramos observados, manteniendo el cargo fijo y escalando cada impuesto', () => {
  const sample = { ...bill, taxes: { 'IVA 21%': 6300, 'C.A.P.': 300 }, total: 36600 }
  const estimate = simulate(sample, 120)
  assert.ok(estimate.ok)
  assert.deepEqual(estimate.tiers.map(t => [t.kwh, t.amount]), [[100, 10000], [20, 3000]])
  assert.equal(estimate.fixed, 5000)
  assert.equal(estimate.base, 18000)
  assert.deepEqual(estimate.taxes, { 'IVA 21%': 3780, 'C.A.P.': 180 })
  assert.equal(estimate.total, 21960)
  const same = simulate(sample, 200)
  assert.ok(same.ok)
  assert.equal(same.total, sample.total)
  const zero = simulate(sample, 0)
  assert.ok(zero.ok)
  assert.equal(zero.total, 6100)
})

test('rechaza valores fuera de la cobertura, tramos desordenados y facturas sin conciliar', () => {
  for (const kwh of [201, -1, NaN, Infinity]) assert.equal(simulate(bill, kwh).ok, false)
  assert.equal(simulate({ ...bill, tiers: [...bill.tiers].reverse() }, 50).ok, false)
  assert.equal(simulate({ ...bill, fixed: null }, 50).ok, false)
  assert.equal(simulate({ ...bill, total: 99999 }, 50).ok, false)
})

test('separa bonificaciones en comparaciones, ajusta por IPC y las conserva en el simulador', () => {
  const credited = { ...bill, discounts: { Bonificación: -1000 }, base: 29000, total: 35090, taxes: { 'IVA 21%': 6090 } }
  const { rows } = analyze([bill, { ...credited, period: '2025-1' }], cpi, true)
  assert.equal(rows[1]!.discounts!.Bonificación, -2000)
  const { parts } = compare(rows, rows[1]!, 'previous')
  assert.deepEqual(parts.filter(p => p.amount), [
    { label: 'Bonificaciones', amount: -2000 }, { label: 'Impuestos', amount: -420 },
  ])
  const partial = simulate(credited, 120)
  assert.ok(partial.ok)
  assert.equal(partial.base, 17000)
  assert.equal(partial.total, 20570)
  const same = simulate(credited, 200)
  assert.ok(same.ok)
  assert.equal(same.total, credited.total)
})

test('usa la tarifa efectiva en tramos parciales sin modificar los precios impresos', () => {
  const tiers = bill.tiers.map(t => ({ ...t, rate: t.rate + 0.2 }))
  const partial = simulate({ ...bill, tiers }, 120)
  assert.ok(partial.ok && partial.usesEffectiveRates)
  assert.deepEqual(partial.tiers.map(t => [t.rate, t.amount]), [[1, 10000], [1.5, 3000]])
  assert.equal(partial.total, 21780)
  assert.equal(tiers[1]!.rate, 1.7)
  assert.equal(simulate({ ...bill, tiers: [tiers[0]!, bill.tiers[1]!] }, 120).ok, false)
})

test('respeta el último tramo observado y redondea medio centavo al calcular un tramo parcial', () => {
  const sample = {
    ...bill, base: 25050, taxes: { 'IVA 21%': 5261 }, total: 30311,
    tiers: [bill.tiers[0]!, { name: 'Últimos', kwh: 100, rate: 1.005, amount: 10050 }],
  }
  const result = simulate(sample, 101)
  assert.ok(result.ok)
  assert.equal(result.tiers[1]!.amount, 101)
  assert.equal(simulate(sample, 201).ok, false)
})
