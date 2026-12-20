const currency = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' })
const decimal = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })
const precise = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 8 })
const percent = new Intl.NumberFormat('es-AR', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 })
const month = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export const money = (v: number | null) => v === null ? '—' : currency.format(v / 100)
export const signed = (v: number) => (v > 0 ? '+' : '') + money(v)
export const num = (v: number | null) => v === null ? '—' : decimal.format(v)
export const rate = (v: number) => precise.format(v)
export const dateLabel = (date: string) => date ? date.split('-').reverse().join('/') : 'Sin fecha'
export const monthLabel = (ym: string | null) => ym ? month.format(new Date(ym + '-01T00:00:00Z')) : 'sin datos'
export function periodLabel(period: string) {
  const [y, b] = period.split('-')
  return b ? b + '° bim. ' + y : 'Sin período'
}
export function change(now: number | null, before?: number | null) {
  return now === null || before == null || before <= 0 ? null : percent.format((now - before) / before)
}
