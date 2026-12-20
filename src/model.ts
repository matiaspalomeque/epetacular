// Amounts are integer Argentine centavos. Unit prices keep the precision printed in ARS/kWh.
export interface Tier {
  name: string
  kwh: number
  rate: number // Unit price printed on the bill.
  rateDecimals?: number // Printed precision, including trailing zeros.
  amount: number
}

export function effectiveRate(tier: Tier) {
  return tier.kwh > 0 ? tier.amount / (100 * tier.kwh) : null
}

export interface Bill {
  id: string
  filename: string
  account: string
  invoice: string
  issued: string // YYYY-MM-DD
  period: string // YYYY-B, B = 1…6, or empty if unreadable
  days: number | null
  kwh: number | null
  estimatedByEpe?: boolean
  total: number | null
  base: number | null // importe básico, includes fixed fee
  fixed: number | null
  discounts?: Record<string, number> // Negative credits applied before taxes.
  taxes: Record<string, number>
  tiers: Tier[]
  notes: string[] // extraction warnings
  edited?: boolean
}

export function discountTotal(discounts: Bill['discounts']) {
  return Object.values(discounts ?? {}).reduce((sum, amount) => sum + amount, 0)
}

export type Cpi = Record<string, number> // YYYY-MM
export type Validation = { status: 'verified' | 'review' | 'invalid', issues: string[], usesEffectiveRates?: true }
