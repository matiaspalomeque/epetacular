import { useState } from 'react'
import { CalendarDays, CircleHelp, Download, FileSpreadsheet, FileText, Info } from 'lucide-react'
import { analyze } from './analytics.ts'
import { Consumption, Costs, Overview } from './Analysis.tsx'
import { Modal } from './Invoices.tsx'
import { dateLabel, monthLabel, periodLabel } from './format.ts'
import type { Bill, Cpi } from './model.ts'
import type { Entry } from './library.ts'
import { toCsv, toXlsx } from './export.ts'

export type Tab = 'Resumen' | 'Consumo' | 'Costos' | 'Facturas'

function download(rows: Bill[], extension: 'csv' | 'xlsx', month?: string) {
  const file = extension === 'csv' ? new Blob([toCsv(rows, month)], {type:'text/csv;charset=utf-8'}) :
    new Blob([new Uint8Array(toXlsx(rows, month))], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = 'EPEtacular-' + (month ? 'IPC-' + month : 'nominal') + '.' + extension
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

interface DashboardProps {
  entries: Entry[]
  account: string
  choose: (value: string) => void
  cpi: Cpi
  tab: Exclude<Tab, 'Facturas'>
  go: (tab: Tab) => void
}
export function Dashboard({ entries, account, choose, cpi, tab, go }: DashboardProps) {
  const [real, setReal] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [modal, setModal] = useState<'ipc' | 'export' | null>(null)
  const accounts = [...new Set(entries.map(e => e.bill.account))]
  const available = entries.filter(e => e.bill.account === account && e.included).map(e => e.bill)
  const dates = [...new Set(available.map(b => b.issued))].sort()
  const start = dates.includes(from) ? from : ''
  const end = dates.includes(to) ? to : ''
  const filtered = available.filter(b => b.issued >= start && (!end || b.issued <= end))
  const analysis = analyze(filtered, cpi, real)
  const { baseMonth, missingCpi, rows } = analysis
  const nominalById = new Map(filtered.map(b => [b.id, b]))
  const original = rows.map(r => nominalById.get(r.id)!)
  const missing = missingCpi.length > 0 || !baseMonth
  const now = new Date()
  const staleBefore = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 3, 1)).toISOString().slice(0, 7)
  const needsReview = entries.filter(e => e.status !== 'verified')
  const excluded = entries.filter(e => !e.included).length
  const reset = () => { setFrom(''); setTo('') }
  return <>
    <section className="toolbar" aria-label="Filtros del análisis">
      <label>Suministro
        <select aria-label="Suministro" value={account} onChange={e => { choose(e.target.value); reset() }}>
          {accounts.map(key => <option value={key} key={key}>{key || 'Sin identificar'}</option>)}
        </select>
      </label>
      <label>Desde<select aria-label="Desde fecha de emisión" value={start} onChange={e => setFrom(e.target.value)}>
        <option value="">Inicio</option>
        {dates.map(date => <option key={date} value={date} disabled={!!end && date > end}>{dateLabel(date)}</option>)}
      </select></label>
      <label>Hasta<select aria-label="Hasta fecha de emisión" value={end} onChange={e => setTo(e.target.value)}>
        <option value="">Última</option>
        {dates.map(date => <option key={date} value={date} disabled={date < start}>{dateLabel(date)}</option>)}
      </select></label>
      <div className="row ipc">
        <label className="check"><input type="checkbox" className="switch" disabled={missing} checked={analysis.real}
          onChange={e => setReal(e.target.checked)}/> Ajustar por IPC</label>
        <button type="button" className="icon" aria-label="¿Cómo funciona el ajuste por IPC?" onClick={() => setModal('ipc')}><CircleHelp/></button>
      </div>
      <button className="secondary" disabled={!rows.length} onClick={() => setModal('export')}><Download/> Exportar</button>
    </section>
    <div className="caption">
      <span><CalendarDays/> {rows.length} {rows.length === 1 ? 'factura' : 'facturas'} por fecha de emisión</span>
      <span>{analysis.real ? 'Pesos de ' + monthLabel(baseMonth) : 'Valores nominales'}</span>
      {(start || end) && <button className="text-btn" onClick={reset}>Ver todo el historial</button>}
    </div>
    {needsReview.length > 0 && <div className="notice warn">
      {needsReview.length} {needsReview.length === 1 ? 'factura para revisar.' : 'facturas para revisar.'} {excluded > 0 && excluded + ' fuera del análisis.'}
      <button className="text-btn" onClick={() => go('Facturas')}>Revisar facturas</button>
    </div>}
    {!account && available.length > 1 && <div className="notice warn">Estas facturas no tienen suministro identificado. Verificá que correspondan al mismo domicilio o asignales un suministro en Facturas.</div>}
    {missing && rows.length > 0 && <p className="notice warn">
      {baseMonth ? 'Falta IPC para ' + missingCpi.map(monthLabel).join(', ') + '. ' : 'No se pudo cargar el IPC. '}
      Se muestran importes nominales. {baseMonth && 'Podés cambiar el rango para usar meses con cobertura.'}
    </p>}
    {!missing && baseMonth < staleBefore && <p className="notice warn">
      El IPC disponible llega hasta {monthLabel(baseMonth)}. Los importes ajustados corresponden a ese mes.
    </p>}
    {analysis.gaps.length > 0 && <p className="notice"><Info/> {analysis.gaps.length === 1 ? 'Falta un bimestre' : 'Faltan ' + analysis.gaps.length + ' bimestres'} en el rango elegido. {analysis.gaps.slice(0,6).map(periodLabel).join(', ')}{analysis.gaps.length > 6 ? '…' : ''}</p>}
    {analysis.insights.map(s => <p className="notice" key={s}><Info/>{s}</p>)}
    {!rows.length ? <section className="panel empty"><h2>Sin facturas para analizar</h2>
      <p>Revisá las fechas, los totales y las facturas que comparten un mismo bimestre.</p>
      <button className="primary" onClick={() => go('Facturas')}>Revisar facturas</button></section> :
      tab === 'Resumen' ? <Overview analysis={analysis} costs={() => go('Costos')}/> :
      tab === 'Consumo' ? <Consumption analysis={analysis}/> : <Costs analysis={analysis} bills={original}/>}
    {modal === 'ipc' && <Modal title="Ajuste por inflación" close={() => setModal(null)}>
      <p>El Índice de Precios al Consumidor (IPC) del INDEC permite comparar facturas de distintas fechas en pesos del mismo mes.</p>
      <p>Multiplicamos cada importe por el índice de {monthLabel(baseMonth)} y lo dividimos por el índice del mes de emisión. Los kWh y los días no cambian.</p>
      <p>Si falta un índice en el rango elegido, usamos importes nominales en todo el rango. El simulador y la lista de facturas siempre muestran valores originales.</p>
      <a href="https://www.indec.gob.ar/ftp/cuadros/economia/serie_ipc_divisiones.csv" target="_blank" rel="noreferrer">Descargar la serie del INDEC (CSV)</a>
    </Modal>}
    {modal === 'export' && <Modal title="Exportar facturas" close={() => setModal(null)}>
      <p>Se exportan {rows.length} facturas con los filtros actuales, en {analysis.real ? 'pesos de ' + monthLabel(baseMonth) : 'pesos nominales'}. Los datos sin lectura quedan en blanco.</p>
      <div className="modal-actions">{(['csv','xlsx'] as const).map(ext => <button key={ext} className={ext === 'csv' ? 'secondary' : 'primary'}
        onClick={() => { download(rows, ext, analysis.real ? baseMonth ?? undefined : undefined); setModal(null) }}>
        {ext === 'csv' ? <><FileText/> CSV</> : <><FileSpreadsheet/> Excel (.xlsx)</>}
      </button>)}</div>
    </Modal>}
  </>
}
