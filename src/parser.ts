import type { Bill, Tier, Validation } from './model.ts'
import { discountTotal } from './model.ts'

// Parse the two decimal places as digits. Rounding an ARS float can lose a cent.
export function parseMoney(input: string): number | null {
  const text = input.trim()
  const credit = text.startsWith('(') && text.endsWith(')')
  const value = credit ? text.slice(1, -1).trim() : text
  const match = /^([+-]?)\s*(?:ARS|\$)?\s*\**\s*([+-]?)\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/i.exec(value)
  if (!match || (match[1] && match[2]) || (credit && (match[1] || match[2]))) return null
  const cents = Number(match[3]!.replaceAll('.', '') + (match[4] ?? '').padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) return null
  return (credit || (match[1] || match[2]) === '-') && cents ? -cents : cents
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const timestamp = Date.parse(date)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(date)
}

function issueDate(text: string): string {
  const m = /\bFECHA\s+(?:DE\s+)?EMISION\s*:?\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(text)
  if (!m) return ''
  const date = [m[3], m[2]!.padStart(2, '0'), m[1]!.padStart(2, '0')].join('-')
  return validDate(date) ? date : ''
}

function bimester(text: string): string {
  const m = /\b(?:(?:PERIODO|BIMESTRE)\s*:?\s*|R\s+(?:\d+\s+){5})0?([1-6])\s*[/-]\s*(\d{4}|\d{2})\b(?!\/)/.exec(text)
  if (!m) return ''
  const year = m[2]!
  return (year.length === 2 ? '20' + year : year) + '-' + m[1]
}

function identifier(text: string, label: string, invoice = false): string {
  const separator = invoice ? String.raw`(?:\s*[-/]\s*| (?=\d{6,}\b))` : String.raw`\s*[-/]\s*`
  const pattern = new RegExp(String.raw`\b${label}\b\s*:?\s*(?:N(?:RO|UMERO)?\.?[°ºO]?)?\s*:?\s*(\d+(?:${separator}\d+)*)\b`)
  return pattern.exec(text)?.[1]?.replaceAll(/\s*([/-])\s*/g, '$1').replaceAll(' ', '-') ?? ''
}

// Never span arbitrary text between a label and its amount. A missing field
// must not pick up the next line's value, even when PDF.js joins both lines.
const money = String.raw`([+-]?\s*(?:\$|ARS)\s*\**\s*[+-]?\s*[\d.,]+)(?![\w.,])`
function amount(text: string, label: string): number | null {
  const m = new RegExp(String.raw`\b(?:${label})\s*[:=]?\s*${money}`).exec(text)
  return m ? parseMoney(m[1]!) : null
}

function readTotal(text: string, base: number | null, taxes: Bill['taxes'], notes: string[]): number | null {
  // An overdue installment has its own "Importe Total" after the due date.
  const installment = String.raw`(?:CUOTA|VENCIMIENTO)\s*(?:N[°º]?)?\s*[12]\s*:?\s*(?:FECHA\s*:?\s*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\s*)?`
  const pattern = new RegExp(String.raw`\b(${installment})?(?<!SUB[ -])(?<!CONSUMO )(?:IMPORTE )?TOTAL(?: A PAGAR)?\s*[:=]?\s*${money}`, 'g')
  const totals = new Set<number>()
  for (const match of text.matchAll(pattern)) {
    if (match[1]) continue
    const value = parseMoney(match[2]!)
    if (value === null) continue
    totals.add(value)
  }
  if (totals.size <= 1) return totals.values().next().value ?? null
  notes.push('Hay distintos importes totales. Confirmá cuál corresponde.')
  if (base === null || !Object.keys(taxes).length) return null
  const expected = Object.values(taxes).reduce((sum, tax) => sum + tax, base)
  const matching = [...totals].filter(value => Math.abs(value - expected) <= 1)
  return matching.length === 1 ? matching[0]! : null
}

const tierNames: Record<string, string> = {
  PRIMEROS: 'Primeros', SEGUNDOS: 'Segundos', TERCEROS: 'Terceros', ULTIMOS: 'Últimos',
}

function readTiers(text: string, notes: string[]): Tier[] {
  const names = Object.keys(tierNames).join('|')
  const pattern = new RegExp(String.raw`\b(${names})\s+([\d.]+)\s*KWH\s*(?:\(\s*|[X×]\s*\$\s*)([\d.,]+)\s*(?:\$\s*\/\s*KWH\s*\)|=)\s*${money}`, 'g')
  const tiers: Tier[] = []
  for (const match of text.matchAll(pattern)) {
    const name = tierNames[match[1]!]!
    const kwh = quantity(match[2]!)
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(match[3]!)) continue
    const rate = Number(match[3]!.replaceAll('.', '').replace(',', '.'))
    const rateDecimals = match[3]!.split(',')[1]?.length ?? 0
    const value = parseMoney(match[4]!)
    if (kwh === null || !Number.isFinite(rate) || value === null) continue
    tiers.push({ name, kwh, rate, rateDecimals, amount: value })
  }
  const count = text.match(new RegExp(String.raw`\b(?:${names})\s+[\d.,]+\s*KWH`, 'g'))?.length ?? 0
  if (count !== tiers.length) notes.push('No se pudieron leer todos los tramos.')
  return tiers
}

const taxLabels: Record<string, string> = {
  'Ley 6604-FER': String.raw`LEY\s*(?:N\.?[°º]?)?\s*6604\s*-?\s*FER`,
  'Ord. Mun. 1592/62': String.raw`ORD\.?\s*MUN\.?\s*(?:N\.?[°º]?)?\s*1592/62`,
  'Ord. Mun. 1618/62': String.raw`ORD\.?\s*MUN\.?\s*(?:N\.?[°º]?)?\s*1618/62`,
  'Ley 7797': String.raw`LEY\s*(?:N\.?[°º]?)?\s*7797`,
  'C.A.P.': String.raw`(?:CUOTA DE ALUMBRADO PUBLICO\s*\(C\.A\.(?:P\.?)?\)|(?<!MAS )(?<!\+ )C\.\s*A\.\s*P\.?)`,
  'Energías Renovables': String.raw`ENERGIAS\s+RENOVABLES`,
  IVA: String.raw`(?:I\.?\s*V\.?\s*A\.?(?: CONSUMIDOR FINAL)?|CONSUMIDOR FINAL(?= \(\d))`,
}

function readTaxes(text: string): Bill['taxes'] {
  const taxes: Bill['taxes'] = {}
  for (const [name, label] of Object.entries(taxLabels)) {
    const percentage = String.raw`(?:\(?\s*(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:(?:DEL|SOBRE) (?:EL )?(?:IMPORTE )?BASICO(?: (?:MAS|\+) C\.A\.?(?:P\.?)?)?)?\s*\)?\s*)?`
    const basis = String.raw`(?:S(?:/|OBRE)\s*(?:\$\s*[\d.,]+|(?:IMPORTE )?BASICO)\s*)?`
    const pattern = new RegExp(String.raw`\b${label}\s*:?\s*${percentage}${basis}[:=]?\s*${money}`, 'g')
    for (const match of text.matchAll(pattern)) {
      const value = parseMoney(match[2]!)
      if (value === null) continue
      const rate = match[1] && Number(match[1].replace(',', '.')).toString().replace('.', ',')
      const key = name === 'IVA' && rate ? 'IVA ' + rate + '%' : name
      taxes[key] = (taxes[key] ?? 0) + value
    }
  }
  return taxes
}

function quantity(input: string): number | null {
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(input)) return null
  const value = Number(input.replaceAll('.', ''))
  return Number.isSafeInteger(value) ? value : null
}

function readDiscounts(text: string, notes: string[]) {
  const discounts: Record<string, number> = {}
  const name = 'Bonificación por Demanda no Abastecida'
  const credit = String.raw`(\(\s*(?:\$|ARS)?\s*\**\s*[\d.,]+\s*\))`
  const pattern = new RegExp(String.raw`\bBONIFICACION POR DEMANDA NO ABASTECIDA\b\s*[:=]?\s*(?:${credit}|${money})?`, 'g')
  for (const match of text.matchAll(pattern)) {
    const value = parseMoney(match[1] ?? match[2] ?? '')
    if (value === null) notes.push('Revisá el importe de la bonificación por demanda no abastecida.')
    else discounts[name] = (discounts[name] ?? 0) - Math.abs(value)
  }
  return discounts
}

function matchesBase(tiers: Tier[], fixed: number | null, base: number | null, discounts: Bill['discounts']): boolean {
  if (fixed === null || base === null) return false
  const sum = tiers.reduce((total, tier) => total + tier.amount, fixed + discountTotal(discounts))
  return Math.abs(sum - base) <= 1
}

function matchesTier({ rate, rateDecimals, kwh, amount }: Tier): boolean {
  const cents = rate * kwh * 100
  if (Math.abs(Math.round(cents) - amount) <= 1) return true
  // EPE prints unit rates to four decimals. Allow half the last printed digit
  // per kWh and half a cent for rounding the charge, only for detailed rates.
  if (rateDecimals === undefined || rateDecimals < 4) return false
  return Math.abs(cents - amount) <= kwh * 50 / 10 ** rateDecimals + 0.5
}

// A common price change can be a flat amount per kWh or the same percentage.
// Each billed amount represents an interval of half a cent on either side.
function uniformRateChange(tiers: Tier[]): boolean {
  if (tiers.length < 2) return false
  let minShift = -Infinity, maxShift = Infinity
  let minFactor = 0, maxFactor = Infinity
  for (const { kwh, rate, amount } of tiers) {
    if (kwh <= 0 || rate <= 0 || amount <= 0) return false
    const printed = rate * 100
    const low = (amount - 0.5) / kwh
    const high = (amount + 0.5) / kwh
    minShift = Math.max(minShift, low - printed)
    maxShift = Math.min(maxShift, high - printed)
    minFactor = Math.max(minFactor, low / printed)
    maxFactor = Math.min(maxFactor, high / printed)
  }
  return minShift < maxShift || minFactor < maxFactor
}

export function parseBill(text: string, filename: string, id: string): Bill {
  text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[−–]/g, '-').replace(/\s+/g, ' ')
  const notes: string[] = []
  const tiers = readTiers(text, notes)
  // The charge printed in the amount column can differ from the monthly reference price.
  const fixed = amount(text, String.raw`CUOTA (?:DE )?SERVICIO(?:\s*:?\s*[\d.,]+\s*\$\s*/\s*MES)?`)
  const base = amount(text, 'IMPORTE BASICO')
  const discounts = readDiscounts(text, notes)
  const days = /\b(?:CANT(?:IDAD)?\.? (?:DE )?)?DIAS\s*:?\s*(\d+)\b/.exec(text)
  const usage = /\bCONSUMO TOTAL\s*:?\s*(?:\(\s*\*\s*\)\s*)?([\d.]+)\s*KWH/.exec(text)
    ?? /\bCONSUMO(?: DE ENERGIA(?: ACTIVA)?| FACTURADO| ACTIVO)?\s*:?\s*([\d.]+)\s*KWH/.exec(text)
  let kwh = usage ? quantity(usage[1]!) : null
  if (!usage && tiers.length && !notes.length && matchesBase(tiers, fixed, base, discounts)) {
    kwh = tiers.reduce((sum, tier) => sum + tier.kwh, 0)
    notes.push('Se calculó el consumo a partir de los tramos. Confirmá el valor.')
  }
  const estimatedByEpe = /\(\s*\*\s*\)\s*CONSUMO ESTIMADO\b|\bCONSUMO FACTURADO SEGUN PROMEDIO ANUAL\b/.test(text)
  const taxes = readTaxes(text)
  const total = readTotal(text, base, taxes, notes)
  if (Object.hasOwn(taxes, 'IVA')) notes.push('No se pudo identificar la alícuota del IVA.')
  return {
    id, filename,
    account: identifier(text, '(?<!DIRECCION DEL )SUMINISTRO') || identifier(text, 'CUENTA') || identifier(text, 'CLIENTE'),
    invoice: identifier(text, String.raw`LIQ\.? DE SERV\.? PUBLICOS`, true) || identifier(text, 'FACTURA(?: [ABC])?', true) || identifier(text, 'NUMERO INTERNO', true),
    issued: issueDate(text), period: bimester(text), days: days ? quantity(days[1]!) : null,
    kwh, estimatedByEpe, total, base, fixed, discounts, taxes, tiers, notes,
  }
}

export function validateBill(bill: Bill): Validation {
  const { issued, period, days, kwh, total, fixed, base, discounts, taxes, tiers } = bill
  const issues: string[] = []
  if (!validDate(issued)) issues.push('Falta una fecha de emisión válida.')
  if (!Number.isSafeInteger(total)) issues.push('Falta un importe total válido.')
  const invalid = issues.length > 0
  issues.push(...bill.notes)
  if (!/^\d{4}-[1-6]$/.test(period)) issues.push('Falta un bimestre válido.')
  if (days === null || !Number.isSafeInteger(days) || days <= 0) issues.push('Faltan los días facturados.')
  if (kwh === null || !Number.isSafeInteger(kwh) || kwh < 0) {
    issues.push('Falta un consumo válido.')
  } else if (kwh && !tiers.length) {
    issues.push('Falta el detalle de tramos.')
  } else if (tiers.length && tiers.reduce((sum, tier) => sum + tier.kwh, 0) !== kwh) {
    issues.push('La suma de los tramos no coincide con el consumo.')
  }
  if (fixed === null) issues.push('Falta la cuota de servicio.')
  if (base === null) issues.push('Falta el importe básico.')
  if (fixed !== null && base !== null && (tiers.length || kwh === 0) && !matchesBase(tiers, fixed, base, discounts)) {
    issues.push('La cuota, los tramos y las bonificaciones no suman el importe básico.')
  }
  const values = Object.values(taxes)
  if (!values.length) issues.push('Falta el detalle de impuestos.')
  if (base !== null && total !== null && Math.abs(values.reduce((sum, value) => sum + value, base) - total) > 1) {
    issues.push('El básico y los impuestos leídos no suman el total. Revisá si hay otros cargos o descuentos.')
  }
  const mismatches = tiers.filter(tier => !matchesTier(tier))
  if (!issues.length && mismatches.length === tiers.length && uniformRateChange(tiers)) {
    return { status: 'verified', issues, usesEffectiveRates: true }
  }
  for (const tier of mismatches) {
    issues.push('Revisá la tarifa y el importe del tramo «' + tier.name + '».')
  }
  return { status: invalid ? 'invalid' : issues.length ? 'review' : 'verified', issues }
}
