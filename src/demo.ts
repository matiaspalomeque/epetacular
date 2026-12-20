import type { Bill } from './model.ts'

// Fictional household. Keep the fixture derived from quantities and rates so it reconciles exactly.
export const example: Bill[] = [468, 395, 283, 352, 311, 408, 547, 447, 341, 374, 365, 454, 582, 463, 389, 371]
  .map((kwh, i) => {
    const year = 2024 + Math.floor(i / 6)
    const b = i % 6 + 1
    const issued = year + '-' + String(2 * b).padStart(2, '0') + '-18'
    const fixed = 220000 + i * 29600
    const price = i === 15 ? 142 : 39 + 5 * i
    const tiers = ['Primeros', 'Segundos', 'Terceros', 'Últimos'].map((name, j) => {
      const amountKwh = Math.max(0, Math.min(150, kwh - j * 150))
      const rate = (price * 1000 + j * 18546) / 1000
      return { name, kwh: amountKwh, rate, amount: Math.round(rate * amountKwh * 100) }
    }).filter(t => t.kwh > 0)
    const base = fixed + tiers.reduce((sum, t) => sum + t.amount, 0)
    const taxes = {
      'IVA 21%': Math.round(base * 0.21),
      'C.A.P.': Math.round(base * 0.055),
      'Ley 7797': Math.round(base * 0.015),
      'Energías Renovables': Math.round(base * 0.008),
    }
    return {
      id: 'demo-' + i, account: 'Ejemplo', invoice: '0001-' + String(35600 + i),
      filename: 'EPE-' + year + '-' + b + '.pdf', period: year + '-' + b, issued,
      days: [60, 61, 60, 62, 61, 61][b - 1]!, kwh, tiers, fixed, base, taxes,
      total: base + Object.values(taxes).reduce((sum, t) => sum + t, 0), notes: [],
    }
  })
