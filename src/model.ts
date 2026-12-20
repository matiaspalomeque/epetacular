// Amounts are integer Argentine centavos. Unit prices keep the precision printed in ARS/kWh.
export interface Tier {
  name: string
  kwh: number
  rate: number
  rateDecimals?: number // Printed precision, including trailing zeros.
  amount: number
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
  taxes: Record<string, number>
  tiers: Tier[]
  notes: string[] // extraction warnings
  edited?: boolean
}

export type Cpi = Record<string, number> // YYYY-MM
export type Validation = { status: 'verified' | 'review' | 'invalid', issues: string[] }
