import type { Bill, Cpi, Tier } from './model.ts'
import { discountTotal, effectiveRate } from './model.ts'
import { validateBill } from './parser.ts'

export interface Row extends Bill {
  daily: number | null
  costPerKwh: number | null // centavos, including taxes
  taxTotal: number | null
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const known = (value: number | null | undefined): value is number => Number.isFinite(value)
const positive = (value: number | null | undefined): value is number => known(value) && value > 0

function index(period: string) {
  if (!/^\d{4}-[1-6]$/.test(period)) return null
  return Number(period.slice(0, 4)) * 6 + Number(period[5]) - 1
}

function periodAt(i: number) {
  return Math.floor(i / 6) + '-' + (i % 6 + 1)
}

// Use the issue month only for sorting. Never infer a missing billing period.
function sortKey(bill: Bill) {
  const period = index(bill.period)
  if (period !== null) return period
  const month = Number(bill.issued.slice(5, 7))
  return Number(bill.issued.slice(0, 4)) * 6 + Math.ceil(month / 2) - 1
}

function missingPeriods(rows: Row[]) {
  const gaps: string[] = []
  let previous: number | null = null
  for (const period of rows.map(row => index(row.period)).filter(known)) {
    if (previous !== null) {
      for (let i = previous + 1; i < period; i++) gaps.push(periodAt(i))
    }
    previous = period
  }
  return gaps
}

function toRow(bill: Bill, factor: number): Row {
  const money = (amount: number) => Math.round(amount * factor)
  const { kwh, days } = bill
  const total = known(bill.total) ? money(bill.total) : null
  const adjust = (items: Record<string, number>) =>
    Object.fromEntries(Object.entries(items).map(([key, amount]) => [key, money(amount)]))
  const taxes = adjust(bill.taxes)
  const amounts = Object.values(taxes)
  return {
    ...bill, total, taxes, discounts: adjust(bill.discounts ?? {}),
    base: known(bill.base) ? money(bill.base) : null,
    fixed: known(bill.fixed) ? money(bill.fixed) : null,
    tiers: bill.tiers.map(t => ({ ...t, rate: t.rate * factor, amount: money(t.amount) })),
    daily: known(kwh) && positive(days) ? kwh / days : null,
    costPerKwh: known(total) && positive(kwh) ? total / kwh : null,
    taxTotal: amounts.length ? sum(amounts) : null,
  }
}

function dailyAverage(rows: Row[]) {
  const days = sum(rows.map(row => row.days).filter(known))
  return days > 0 ? sum(rows.map(row => row.kwh).filter(known)) / days : null
}

function project(measured: Row[]) {
  const sample = measured.slice(-3)
  const daily = dailyAverage(sample)
  if (sample.length < 2 || daily === null) return null
  return {
    kwh: Math.round(60 * daily), days: 60, count: sample.length,
    method: `Estimación para 60 días según el consumo diario de las últimas ${sample.length} facturas con kWh y días. Se divide el total de kWh por el total de días y se multiplica por 60. No contempla cambios estacionales.`,
  }
}

function insightsFor(rows: Row[]) {
  const latest = rows.at(-1)
  if (!latest) return []
  if (latest.daily === null) return ['Faltan los kWh o los días de la última factura para comparar el consumo diario.']
  const history = rows.slice(0, -1).map(row => row.daily).filter(known).sort((a, b) => a - b)
  if (history.length < 3) return []
  const mid = Math.floor(history.length / 2)
  const median = history.length % 2 ? history[mid]! : (history[mid - 1]! + history[mid]!) / 2
  if (!positive(median)) return []
  const change = (latest.daily - median) / median
  if (Math.abs(change) < 0.3) return []
  return [`El consumo diario de la última factura fue un ${Math.round(Math.abs(change) * 100)} % ${change > 0 ? 'mayor' : 'menor'} que la mediana de las ${history.length} facturas anteriores con datos. La época del año puede influir.`]
}

/** Use a single account with duplicates resolved. Never combine nominal and adjusted amounts. */
export function analyze(bills: readonly Bill[], cpi: Cpi, real = false) {
  const months = Object.keys(cpi).filter(key => /^\d{4}-(0[1-9]|1[0-2])$/.test(key) && positive(cpi[key]))
  const baseMonth = months.sort().at(-1) ?? null
  const missingCpi = [...new Set(bills.map(b => b.issued.slice(0, 7) || 'sin fecha de emisión')
    .filter(month => !months.includes(month)))].sort()
  const adjusted = real && baseMonth !== null && missingCpi.length === 0
  const rows = bills.map(b => toRow(b, adjusted ? cpi[baseMonth]! / cpi[b.issued.slice(0, 7)]! : 1))
    .sort((a, b) => sortKey(a) - sortKey(b) || a.issued.localeCompare(b.issued))
  const measured = rows.filter(row => known(row.daily))
  const totals = rows.map(row => row.total).filter(known)
  const consumptions = rows.map(row => row.kwh).filter(known)
  const kwh = consumptions.length ? sum(consumptions) : null

  return {
    rows, real: adjusted, baseMonth, missingCpi,
    total: totals.length === bills.length && totals.length ? sum(totals) : null,
    kwh, avgKwh: kwh === null ? null : kwh / consumptions.length, kwhCount: consumptions.length,
    daily: dailyAverage(measured), gaps: missingPeriods(rows),
    insights: insightsFor(rows), projection: project(measured),
  }
}

export type Analysis = ReturnType<typeof analyze>

export interface Comparison {
  period: string
  previous: Row | null
  delta: number | null
  parts: { label: string, amount: number }[]
  note: string
}

export function compare(rows: readonly Row[], current: Row, mode: 'previous' | 'year'): Comparison {
  const i = index(current.period)
  const period = i === null ? '' : periodAt(i - (mode === 'year' ? 6 : 1))
  const candidates = rows.filter(row => row.account === current.account && row.period === period)
  const previous = period && candidates.length === 1 ? candidates[0]! : null
  const parts: Comparison['parts'] = []
  if (!previous || current.total === null || previous.total === null) {
    const note = !period ? 'Falta el período de la factura elegida.'
      : candidates.length > 1 ? 'Hay más de una factura para el período de referencia.'
      : !previous ? 'Falta la factura del período de referencia.' : 'Falta un importe total.'
    return { period, previous, delta: null, parts, note }
  }

  const delta = current.total - previous.total
  let note = 'Faltan datos para separar el efecto del consumo y el del costo medio.'
  if (known(current.fixed) && known(previous.fixed)) {
    if (known(current.base) && known(previous.base)) {
      const previousDiscount = discountTotal(previous.discounts)
      const currentDiscount = discountTotal(current.discounts)
      const before = previous.base - previous.fixed - previousDiscount
      const after = current.base - current.fixed - currentDiscount
      if (positive(previous.kwh) && positive(current.kwh) && before >= 0 && after >= 0) {
        // Δ(qp) = (q₁ - q₀)p₀ + q₁(p₁ - p₀). Round once to keep the sum exact.
        const volume = Math.round((current.kwh - previous.kwh) * before / previous.kwh)
        parts.push({ label: 'Consumo', amount: volume }, { label: 'Costo medio variable', amount: after - before - volume })
        note = 'La diferencia de kWh se calcula al costo medio anterior, sin cargo fijo ni bonificaciones. El cambio del costo medio incluye el efecto de los tramos y se aplica al consumo actual.'
      } else {
        parts.push({ label: 'Consumo facturado', amount: after - before })
      }
      if (currentDiscount !== previousDiscount) parts.push({ label: 'Bonificaciones', amount: currentDiscount - previousDiscount })
    }
    parts.push({ label: 'Cargo fijo', amount: current.fixed - previous.fixed })
  } else if (known(current.base) && known(previous.base)) {
    parts.push({ label: 'Importe básico', amount: current.base - previous.base })
  }
  if (known(current.taxTotal) && known(previous.taxTotal)) {
    parts.push({ label: 'Impuestos', amount: current.taxTotal - previous.taxTotal })
  } else {
    note += ' Sin el detalle de impuestos de ambas facturas, su diferencia queda incluida en el resto.'
  }
  const remainder = delta - sum(parts.map(part => part.amount))
  if (remainder || !parts.length) parts.push({ label: 'Otros conceptos y redondeo', amount: remainder })
  return { period, previous, delta, parts, note }
}

export type Simulation =
  | { ok: false, reason: string }
  | { ok: true, tiers: Tier[], fixed: number, discounts: Record<string, number>, base: number, taxes: Record<string, number>,
      total: number, usesEffectiveRates: boolean, assumptions: string[] }

/** Reprice only the observed blocks on an original nominal invoice. */
export function simulate(bill: Bill, kwh: number): Simulation {
  if (!Number.isFinite(kwh) || kwh < 0) return { ok: false, reason: 'Ingresá un consumo válido en kWh.' }
  const { base, fixed, tiers, taxes, discounts = {} } = bill
  const { status, usesEffectiveRates = false } = validateBill(bill)
  if (!positive(base) || !known(fixed) || !positive(bill.kwh) || !tiers.length || status !== 'verified') {
    return { ok: false, reason: 'Elegí una factura verificada con consumo, cargo fijo, tramos e impuestos completos.' }
  }
  const order = ['Primeros', 'Segundos', 'Terceros']
  // The final observed block may be printed as «Últimos» even on a two-tier invoice.
  const validOrder = tiers.every((tier, i) =>
    tier.name === order[i] || (tier.name === 'Últimos' && i > 0 && i === tiers.length - 1))
  if (!validOrder) {
    return { ok: false, reason: 'No se puede confirmar el orden de los tramos de esta factura.' }
  }
  if (kwh > bill.kwh) {
    return { ok: false, reason: `La factura cubre hasta ${bill.kwh} kWh. Para simular más, elegí otra con mayor consumo.` }
  }

  const used: Tier[] = []
  let remaining = kwh
  for (const tier of tiers) {
    if (remaining <= 0) break
    const quantity = Math.min(remaining, tier.kwh)
    const rate = usesEffectiveRates ? effectiveRate(tier)! : tier.rate
    // Avoid losing a cent when a printed rate such as 1.005 falls just below a half-cent.
    const cents = usesEffectiveRates ? tier.amount * quantity / tier.kwh : quantity * rate * 100
    const amount = quantity === tier.kwh ? tier.amount : Math.round(cents + cents * Number.EPSILON)
    used.push({ name: tier.name, kwh: quantity, rate, amount })
    remaining -= quantity
  }
  const estimate = fixed + sum(used.map(t => t.amount)) + discountTotal(discounts)
  if (estimate < 0) return { ok: false, reason: 'Las bonificaciones superan los cargos para ese consumo.' }
  const scaled = Object.fromEntries(Object.entries(taxes).map(([name, amount]) => [name, Math.round(amount * estimate / base)]))
  return {
    ok: true, tiers: used, fixed, discounts, base: estimate, taxes: scaled, total: estimate + sum(Object.values(scaled)), usesEffectiveRates,
    assumptions: [
      'Se mantienen los días, el cargo fijo y los precios nominales de los tramos observados en esa factura.',
      ...(Object.keys(discounts).length ? ['Se mantienen las bonificaciones de la factura por su importe original.'] : []),
      'Cada impuesto se estima en la misma proporción del importe básico que en la factura original.',
      'Es una referencia histórica. La liquidación real puede variar por cambios de tarifa, subsidios, mínimos y redondeos.',
    ],
  }
}
