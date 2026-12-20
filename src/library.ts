import type { Bill } from './model.ts'
import { validateBill } from './parser.ts'

export const emptyBill = (id: string): Bill => ({
  id, filename: 'Carga manual', account: '', invoice: '', period: '', issued: '',
  days: null, kwh: null, total: null, base: null, fixed: null, tiers: [], taxes: {}, notes: [],
})

// A different number of trailing zeros on the printed rate is still the same charge.
const tierFields = ['name', 'kwh', 'rate', 'amount']

function sameBill(a: Bill, b: Bill) {
  if (a.id === b.id) return true
  if (a.account !== b.account) return false
  if (a.invoice && b.invoice && a.invoice !== b.invoice) return false
  // A truncated identifier or a reissue can have the same number and different charges.
  if (!a.account && (!a.invoice || !b.invoice)) return false
  return !!a.issued && a.issued === b.issued && !!a.period && a.period === b.period
    && a.total !== null && a.total === b.total && a.kwh === b.kwh && a.days === b.days
    && a.base === b.base && a.fixed === b.fixed
    && JSON.stringify(a.discounts ?? {}) === JSON.stringify(b.discounts ?? {})
    && JSON.stringify(a.taxes) === JSON.stringify(b.taxes)
    && JSON.stringify(a.tiers, tierFields) === JSON.stringify(b.tiers, tierFields)
}

export function mergeBills(existing: Bill[], incoming: Bill[]) {
  const bills = [...existing]
  const skipped: string[] = []
  const refreshed: Bill[] = []
  for (const bill of incoming) {
    const index = bills.findIndex(old => sameBill(old, bill))
    const old = bills[index]
    if (!old) bills.push(bill)
    // Older snapshots contain neither the PDF nor the text needed to recover these fields.
    else if (old.id === bill.id && !old.edited && !old.discounts &&
      (Object.keys(bill.discounts ?? {}).length || (bill.estimatedByEpe && !old.estimatedByEpe))) {
      bills[index] = bill
      refreshed.push(bill)
    } else skipped.push(bill.filename)
  }
  return { bills, skipped, refreshed }
}

// A reissued invoice must be resolved by the user, never silently summed into a bimester.
export function classify(bills: Bill[]) {
  const validated = bills.map(bill => ({ bill, ...validateBill(bill) }))
  const grouped = new Map<string, number>()
  const key = (bill: Bill) => JSON.stringify([bill.account, bill.period])
  for (const { bill, status } of validated) {
    if (bill.period && status !== 'invalid') grouped.set(key(bill), (grouped.get(key(bill)) ?? 0) + 1)
  }
  return validated.map(entry => {
    const conflict = (grouped.get(key(entry.bill)) ?? 0) > 1 && entry.status !== 'invalid'
    if (conflict) return {
      ...entry, status: 'review' as const, included: false,
      issues: ['Dos o más facturas corresponden al mismo suministro y bimestre. Corregí el suministro o eliminá las que no correspondan.', ...entry.issues],
    }
    return { ...entry, included: entry.status !== 'invalid' }
  })
}

export type Entry = ReturnType<typeof classify>[number]

export function snapshot(bills: Bill[]) {
  // Do not persist filenames (sometimes contain a name or address), source text, or PDFs.
  return bills.map(b => ({ ...b, filename: 'Factura ' + (b.invoice || b.period || 'sin identificar') }))
}

export async function historyStore(action: 'read' | 'write' | 'clear', bills: Bill[] = []) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('epetacular', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('history')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Historial bloqueado'))
  })
  try {
    return await new Promise<Bill[] | undefined>((resolve, reject) => {
      const tx = db.transaction('history', action === 'read' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('history')
      const read = action === 'read' ? store.get('bills') : undefined
      if (action === 'clear') store.clear()
      if (action === 'write') store.put(snapshot(bills), 'bills')
      tx.oncomplete = () => resolve(read?.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
