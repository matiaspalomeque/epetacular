import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { CheckCircle2, FileWarning, PencilLine, Plus, Trash2, TriangleAlert, X } from 'lucide-react'
import type { Bill, Tier } from './model.ts'
import { effectiveRate } from './model.ts'
import type { Entry } from './library.ts'
import { dateLabel, money, num, periodLabel, rate } from './format.ts'
import { parseMoney } from './parser.ts'

export function Modal({ title, children, close }: { title: string, children: ReactNode, close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={dialog} onCancel={close} aria-labelledby="modal-title"
    onClick={e => { if (e.target === dialog.current) close() }}>
    <div className="dialog-body">
      <div className="panel-head"><h2 id="modal-title">{title}</h2>
        <button type="button" className="icon" aria-label="Cerrar" onClick={close}><X/></button>
      </div>
      {children}
    </div>
  </dialog>
}

const statusText = { invalid: 'Inválida', review: 'Revisar', verified: 'Verificada' }
interface ListProps {
  entries: Entry[]
  edit: (b: Bill) => void
  remove: (bill: Bill) => void
  manual: () => void
  reset: () => void
  disabled: boolean
}

export function InvoiceList({ entries, edit, remove, manual, reset, disabled }: ListProps) {
  const [pending, setPending] = useState(false)
  const review = entries.filter(e => e.status !== 'verified')
  const visible = (pending && review.length ? review : entries).toSorted((a,b) => b.bill.issued.localeCompare(a.bill.issued))
  return <>
    <div className="section-title">
      <h1>Facturas <span>{entries.length}</span></h1>
      <div className="row">
        <button className="secondary" disabled={disabled} onClick={manual}><Plus/> Cargar a mano</button>
        <button className="text-btn danger" disabled={disabled} onClick={reset}><Trash2/> Limpiar todo</button>
      </div>
    </div>
    <section className="panel">
      <div className="panel-head wrap">
        <span className="muted">Todos los suministros y períodos. Importes originales de cada factura.</span>
        {review.length > 0 && <label className="check"><input type="checkbox" checked={pending}
          onChange={e => setPending(e.target.checked)}/> Solo pendientes ({review.length})</label>}
      </div>
      <ul className="invoices">
        {visible.map(({ bill: b, status, issues, included, usesEffectiveRates }) => <li key={b.id}>
          <div className="invoice-id">
            <strong>{periodLabel(b.period)}</strong>
            <span>{b.filename}</span>
            <span>{b.account ? 'Suministro ' + b.account : 'Sin suministro identificado'} · {dateLabel(b.issued)}{b.edited ? ' · Editada' : ''}</span>
            {Object.entries(b.discounts ?? {}).map(([name, value]) => <span key={name}>{name} · {money(value)}</span>)}
          </div>
          <div className="invoice-amount">
            <strong>{money(b.total)}</strong>
            <span>{num(b.kwh)} kWh · {num(b.days)} días</span>
            {b.estimatedByEpe && <small>Consumo estimado por EPE</small>}
          </div>
          <div><span className={'badge ' + status}>
            {status === 'verified' ? <CheckCircle2/> : status === 'review' ? <TriangleAlert/> : <FileWarning/>}
            {statusText[status]}</span></div>
          <div className="row actions">
            <button className="text-btn" disabled={disabled} onClick={() => edit(b)} aria-label={'Editar ' + b.filename}><PencilLine/>Editar</button>
            <button className="icon danger" disabled={disabled} onClick={() => remove(b)} aria-label={'Eliminar ' + b.filename}><Trash2/></button>
          </div>
          {usesEffectiveRates && <details className="issues">
            <summary>Las tarifas impresas difieren de las efectivas</summary>
            <p>Los tramos suman el consumo total y los cargos cierran con el básico. Para calcular la tarifa efectiva, dividimos el importe de cada tramo por sus kWh.</p>
            <ul>{b.tiers.map(t => <li key={t.name}>{t.name} {num(t.kwh)} kWh · Impresa $ {rate(t.rate)}/kWh · Efectiva $ {rate(effectiveRate(t)!)}/kWh</li>)}</ul>
          </details>}
          {issues.length > 0 && <details className="issues">
            <summary>{included ? 'Incluida con observaciones' : 'Fuera del análisis'} · {issues.length} {issues.length === 1 ? 'detalle' : 'detalles'}</summary>
            <ul>{issues.map((issue,i) => <li key={i}>{issue}</li>)}</ul>
          </details>}
        </li>)}
      </ul>
    </section>
  </>
}

const asInput = (cents: number | null) => cents === null ? '' : (cents / 100).toFixed(2).replace('.', ',')
const concepts = (values: Record<string, number>) => Object.entries(values).map(([name, amount], key) => ({ name, amount, key }))
interface EditProps {
  bill: Bill
  issues: string[]
  close: () => void
  save: (bill: Bill) => string | void
}

export function InvoiceEditor({ bill, issues, close, save }: EditProps) {
  const [error, setError] = useState('')
  const [taxes, setTaxes] = useState(() => concepts(bill.taxes))
  const [discounts, setDiscounts] = useState(() => concepts(bill.discounts ?? {}))
  const [tiers, setTiers] = useState(bill.tiers.map((tier, key) => ({...tier, key})))
  const nextKey = useRef(tiers.length + taxes.length + discounts.length)
  const [year, period] = bill.period.split('-')
  function conceptFields(kind: 'tax' | 'discount') {
    const rows = kind === 'tax' ? taxes : discounts
    const update = kind === 'tax' ? setTaxes : setDiscounts
    const label = kind === 'tax' ? 'impuesto' : 'bonificación'
    return <>
      {rows.map(t => <div key={t.key} className="tax-fields">
        <label>Concepto<input required maxLength={64} name={kind + '-' + t.key} defaultValue={t.name}/></label>
        <label>Importe ($)<input required inputMode="decimal" name={kind + 'Amount-' + t.key} defaultValue={asInput(t.amount)}/></label>
        <button type="button" className="icon danger" aria-label={'Quitar ' + label} onClick={() => update(rows.filter(other => other.key !== t.key))}><X/></button>
      </div>)}
      <button type="button" className="text-btn" onClick={() => update([...rows, {name:'',amount:0,key:nextKey.current++}])}><Plus/> Agregar {label}</button>
    </>
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const field = (key: string) => String(values.get(key) ?? '').trim()
    function price(key: string, required = false) {
      const input = field(key)
      const parsed = parseMoney(input)
      if ((input || required) && parsed === null) throw new Error('Revisá los importes. Usá el formato 1.234,56.')
      return parsed
    }
    function readConcepts(kind: 'tax' | 'discount') {
      const entries = (kind === 'tax' ? taxes : discounts).map(({key}) => {
        const name = field(kind + '-' + key)
        if (!name) throw new Error('Escribí el nombre de cada concepto.')
        const amount = price(kind + 'Amount-' + key, true)!
        return [name, kind === 'discount' ? -Math.abs(amount) : amount] as const
      })
      if (new Set(entries.map(t => t[0])).size < entries.length) throw new Error('Hay conceptos repetidos. Agrupalos en una fila.')
      return Object.fromEntries(entries)
    }
    try {
      const chosenPeriod = field('period')
      if (Boolean(field('year')) !== Boolean(chosenPeriod)) throw new Error('Completá tanto el bimestre como el año o dejá ambos vacíos.')
      const tierValues: Tier[] = tiers.map(({key, rate: originalRate, rateDecimals}) => {
        const rate = field('rate-' + key)
        if (!/^\d+(?:[,.]\d+)?$/.test(rate)) throw new Error('Revisá el precio por kWh de cada tramo.')
        const value = Number(rate.replace(',', '.'))
        return { name: field('tier-' + key), rate: value, rateDecimals: value === originalRate ? rateDecimals : undefined,
          kwh: Number(field('quantity-' + key)), amount: price('tierAmount-' + key, true)! }
      })
      const result = save({
        ...bill, issued: field('issued'), period: chosenPeriod ? field('year') + '-' + chosenPeriod : '',
        account: field('account'), invoice: field('invoice'),
        days: field('days') === '' ? null : Number(field('days')),
        kwh: field('kwh') === '' ? null : Number(field('kwh')),
        total: price('total', true), base: price('base'), fixed: price('fixed'),
        discounts: readConcepts('discount'), taxes: readConcepts('tax'), tiers: tierValues, notes: [], edited: true,
      })
      if (result) setError(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Revisá los datos de la factura.')
    }
  }
  return <Modal title={bill.filename === 'Carga manual' && !bill.edited ? 'Cargar factura' : 'Editar factura'} close={close}>
    {issues.length > 0 && <ul className="notice warn">{issues.map((s,i) => <li key={i}>{s}</li>)}</ul>}
    <p className="muted">Ingresá los importes originales en pesos, por ejemplo 1.234,56. Si un dato no figura, dejalo vacío.</p>
    <form onSubmit={submit}>
      <div className="fields">
        <label>Suministro<input name="account" maxLength={48} defaultValue={bill.account}/></label>
        <label>N° de factura<input name="invoice" maxLength={48} defaultValue={bill.invoice}/></label>
        <label>Fecha de emisión *<input type="date" name="issued" required min="1900-01-01" max="2100-12-31" defaultValue={bill.issued}/></label>
        <label>Total ($) *<input name="total" required inputMode="decimal" defaultValue={asInput(bill.total)}/></label>
        <label>Bimestre<select name="period" defaultValue={period ?? ''}>
          <option value="">Sin dato</option>{[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n}°</option>)}
        </select></label>
        <label>Año<input type="number" name="year" min="1900" max="2100" defaultValue={year}/></label>
        <label>Consumo (kWh)<input name="kwh" type="number" min="0" max="999999999" defaultValue={bill.kwh ?? ''}/></label>
        <label>Días facturados<input name="days" type="number" min="1" max="366" defaultValue={bill.days ?? ''}/></label>
        <label>Importe básico ($)<input name="base" inputMode="decimal" defaultValue={asInput(bill.base)}/></label>
        <label>Cargo fijo ($)<input name="fixed" inputMode="decimal" defaultValue={asInput(bill.fixed)}/></label>
      </div>
      <h3>Bonificaciones sobre el básico</h3>
      {conceptFields('discount')}
      <h3>Impuestos</h3>
      {conceptFields('tax')}
      <h3>Tramos de consumo</h3>
      <p className="muted">Ingresá el precio por kWh impreso y el importe facturado de cada tramo.</p>
      {tiers.map(t => <div className="tier-fields" key={t.key}>
        <label>Tramo<select name={'tier-' + t.key} defaultValue={t.name}>
          {['Primeros','Segundos','Terceros','Últimos'].map(s => <option key={s}>{s}</option>)}
        </select></label>
        <label>kWh<input name={'quantity-' + t.key} required type="number" min="0" max="999999999" defaultValue={t.kwh}/></label>
        <label>$/kWh<input name={'rate-' + t.key} required inputMode="decimal" maxLength={18} defaultValue={String(t.rate).replace('.', ',')}/></label>
        <label>Importe ($)<input name={'tierAmount-' + t.key} required inputMode="decimal" defaultValue={asInput(t.amount)}/></label>
        <button type="button" className="icon danger" aria-label="Quitar tramo" onClick={() => setTiers(tiers.filter(other => other.key !== t.key))}><X/></button>
      </div>)}
      <button type="button" className="text-btn" onClick={() => setTiers([...tiers, {key:nextKey.current++, name:['Primeros','Segundos','Terceros','Últimos'][tiers.length] ?? 'Últimos', kwh:0, rate:0, amount:0}])}><Plus/> Agregar tramo</button>
      {error && <div className="notice warn" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={close}>Cancelar</button>
        <button className="primary">Guardar factura</button></div>
    </form>
  </Modal>
}
