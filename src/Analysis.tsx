import { useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Calculator, ChevronRight, Info, TrendingUp, Zap } from 'lucide-react'
import type { Analysis, Row } from './analytics.ts'
import { compare, simulate } from './analytics.ts'
import type { Bill } from './model.ts'
import { effectiveRate } from './model.ts'
import { Trend, Waterfall, label, palette } from './Charts.tsx'
import { change, money, num, periodLabel, signed, rate } from './format.ts'

const usage = [{ label: 'Consumo', read: (r: Row) => r.kwh }]
const amounts = [{ label: 'Total', read: (r: Row) => r.total }]

export function Overview({ analysis, costs }: { analysis: Analysis, costs: () => void }) {
  const [mode, setMode] = useState<'previous' | 'year'>('previous')
  const { rows } = analysis
  const current = rows.at(-1)!
  const comparison = compare(rows, current, mode)
  const { previous, parts, delta } = comparison
  const reason = parts.filter(p => delta && Math.sign(p.amount) === Math.sign(delta))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0]
  const pct = change(current.total, previous?.total)
  const usageDelta = current.kwh != null && previous?.kwh != null ? current.kwh - previous.kwh : null
  const taxShare = current.total && current.total > 0 && current.taxTotal !== null
    ? num(100 * current.taxTotal / current.total) + ' % del total' : null
  const metrics = [
    [current.estimatedByEpe ? 'Consumo estimado por EPE' : 'Consumo', current.kwh, previous?.kwh, num(current.kwh), 'kWh'],
    ['Promedio diario', current.daily, previous?.daily, num(current.daily), 'kWh/día'],
    ['Costo final por kWh', current.costPerKwh, previous?.costPerKwh, money(current.costPerKwh), ''],
    ['Impuestos leídos', current.taxTotal, previous?.taxTotal, money(current.taxTotal), ''],
  ] as const
  return <>
    <div className="section-title">
      <h1>Última factura <span>{label(current)}</span></h1>
      <div className="segment" aria-label="Comparar con" role="group">
        <button aria-pressed={mode === 'previous'} onClick={() => setMode('previous')}>Bimestre anterior</button>
        <button aria-pressed={mode === 'year'} onClick={() => setMode('year')}>Año anterior</button>
      </div>
    </div>
    <div className="summary-grid">
      <section className="panel latest">
        <span>Total facturado</span>
        <div className="big-money">{money(current.total)}</div>
        {previous && delta !== null ? <>
          <div className="delta">
            {delta !== 0 && (delta > 0 ? <ArrowUpRight/> : <ArrowDownRight/>)}
            <strong>{pct ?? signed(delta)}</strong> vs. {label(previous)}
          </div>
          <p>{delta === 0 ? 'El importe total se mantuvo igual.' :
            <>La factura {delta > 0 ? 'subió' : 'bajó'} <b>{money(Math.abs(delta))}</b>
              {usageDelta !== null && usageDelta * delta < 0 &&
                <> aunque consumiste {num(Math.abs(usageDelta))} kWh {usageDelta < 0 ? 'menos' : 'más'}</>}.
              {reason && (reason.label === 'Otros conceptos y redondeo' ?
                <> Quedan {money(Math.abs(reason.amount))} de diferencia sin clasificar.</> :
                <> La mayor {delta > 0 ? 'suba' : 'baja'} corresponde al concepto «{reason.label}» ({signed(reason.amount)}).</>)}</>}</p>
        </> : <p>{comparison.note} {comparison.period && 'Necesitás el ' + periodLabel(comparison.period) + ' en el rango elegido.'}</p>}
        <button className="text-btn" onClick={costs}>Explorar costos <ChevronRight/></button>
      </section>
      <section className="panel"><h2>{previous ? '¿Qué cambió en tu factura?' : 'Detalle de la factura'}</h2>
        {previous ? <Waterfall current={current} comparison={comparison}/> :
          <dl className="facts">{[['Importe básico', current.base], ['Impuestos leídos', current.taxTotal], ['Total', current.total]].map(([k,v]) =>
            <div key={k}><dt>{k}</dt><dd>{money(v as number | null)}</dd></div>)}</dl>}
      </section>
    </div>
    <div className="metrics">{metrics.map(([name, value, before, text, unit]) =>
      <article key={name}>
        <span>{name}</span><strong>{text} {value !== null && <small>{unit}</small>}</strong>
        <small>{previous && (change(value, before) ?? 'Sin comparación')}
          {name === 'Impuestos leídos' && taxShare && (previous ? ' · ' : '') + taxShare}</small>
      </article>)}</div>
    <div className="grid">
      <Trend title="Consumo por bimestre" rows={rows} series={usage} unit="kWh" bars/>
      <Trend title="Total facturado" rows={rows} series={amounts}/>
    </div>
  </>
}

export function Consumption({ analysis: a }: { analysis: Analysis }) {
  return <>
    <div className="section-title"><h1>Consumo</h1><span>{a.kwhCount} de {a.rows.length} facturas con datos de consumo</span></div>
    <div className="metrics">
      <article><span>Consumo total</span><strong>{num(a.kwh)} <small>kWh</small></strong></article>
      <article><span>Promedio por factura</span><strong>{num(a.avgKwh)} <small>kWh</small></strong></article>
      <article><span>Promedio diario</span><strong>{num(a.daily)} <small>kWh/día</small></strong></article>
      <article><span>Proyección a 60 días</span><strong>{num(a.projection?.kwh ?? null)} <small>kWh</small></strong></article>
    </div>
    <div className="grid">
      <Trend title="Consumo por bimestre" rows={a.rows} series={usage} unit="kWh" bars/>
      <Trend title="Promedio diario" rows={a.rows} series={[{ label: 'Por día', read: r => r.daily }]} unit="kWh/día" bars/>
    </div>
    <section className="panel">
      <h2><TrendingUp/> Estacionalidad</h2>
      <p className="muted">Compará los mismos bimestres de distintos años en kWh por día. El promedio diario tiene en cuenta la cantidad de días de cada factura.</p>
      <div className="table-scroll" tabIndex={0}><table><thead><tr><th>Año</th>
        {[1, 2, 3, 4, 5, 6].map(b => <th key={b}>{b}° bim.</th>)}</tr></thead>
        <tbody>{[...new Set(a.rows.filter(r => r.period).map(r => r.period.slice(0,4)))].map(year =>
          <tr key={year}><th>{year}</th>{[1,2,3,4,5,6].map(b =>
            <td key={b}>{num(a.rows.find(r => r.period === year + '-' + b)?.daily ?? null)}</td>)}</tr>)}</tbody>
      </table></div>
      <p className="hint"><Info/>{a.projection?.method ?? 'Se necesitan dos facturas con consumo y días para estimar los próximos 60 días.'}</p>
    </section>
  </>
}

function Simulator({ bills }: { bills: Bill[] }) {
  const [tariff, setTariff] = useState('')
  const [kwh, setKwh] = useState('')
  const bill = bills.find(b => b.id === tariff) ?? bills.at(-1)!
  const consumption = kwh === '' ? bill.kwh ?? 0 : Number(kwh)
  const result = simulate(bill, consumption)
  return <section className="panel simulator">
    <h2><Calculator/> Simulador de tarifas</h2>
    <p className="muted">Estimá cuánto habrías pagado con los precios de una factura. El resultado se expresa en pesos nominales de ese período.</p>
    <div className="inline-form">
      <label>Tarifa de referencia<select value={bill.id} onChange={e => {setTariff(e.target.value); setKwh('')}}>
        {bills.map(b => <option key={b.id} value={b.id}>{periodLabel(b.period)} · {num(b.kwh)} kWh</option>)}
      </select></label>
      <label>Usar consumo de<select value="" onChange={e => setKwh(e.target.value)}>
        <option value="">Elegí una factura</option>
        {bills.filter(b => b.kwh !== null).map(b => <option key={b.id} value={String(b.kwh)}>{periodLabel(b.period)} · {num(b.kwh)} kWh</option>)}
      </select></label>
      <label>Consumo (kWh)<input type="number" min="0" step="any" placeholder={String(bill.kwh ?? 0)}
        value={kwh} onChange={e => setKwh(e.target.value)}/></label>
    </div>
    {result.ok ? <>
      <div className="sim-result" aria-live="polite"><Zap/> Total estimado para {num(consumption)} kWh <strong>{money(result.total)}</strong></div>
      {result.usesEffectiveRates && <p className="notice"><Info/> Usamos tarifas efectivas porque los precios impresos multiplicados por los kWh no coinciden con los importes facturados.</p>}
      <details><summary>Ver cálculo y supuestos</summary>
        <dl className="facts"><div><dt>Cargo fijo</dt><dd>{money(result.fixed)}</dd></div>
          {result.tiers.map(t => <div key={t.name}><dt>{t.name} {t.kwh} kWh × $ {rate(t.rate)}</dt><dd>{money(t.amount)}</dd></div>)}
          {Object.entries(result.discounts).map(([k,v]) => <div key={'discount-' + k}><dt>{k}</dt><dd>{money(v)}</dd></div>)}
          {Object.entries(result.taxes).map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{money(v)}</dd></div>)}</dl>
        {result.assumptions.map(s => <p key={s}>{s}</p>)}
      </details>
    </> : <p className="notice warn" role="status">{result.reason}</p>}
  </section>
}

export function Costs({ analysis, bills }: { analysis: Analysis, bills: Bill[] }) {
  const { rows } = analysis
  const tiers = [...new Set(rows.flatMap(r => r.tiers.map(t => t.name)))]
  const taxes = [...new Set(rows.flatMap(r => Object.keys(r.taxes)))]
  return <>
    <div className="section-title"><h1>Costos e impuestos</h1><span>Total del rango <b>{money(analysis.total)}</b></span></div>
    <div className="grid">
      <Trend title="Total facturado" rows={rows} series={amounts}/>
      <Trend title="Costo final por kWh" rows={rows} series={[{ label: 'Costo por kWh', read: r => r.costPerKwh, color: '#008377' }]}/>
      <Trend title="Tarifa efectiva por tramo ($/kWh)" rows={rows} precision series={tiers.map(name => ({
        label: name, read: r => {
          const tier = r.tiers.find(t => t.name === name)
          const price = tier && effectiveRate(tier)
          return price == null ? null : price * 100
        },
      }))}/>
      <Trend title="Composición de la factura" rows={rows} series={[
        { label: 'Importe básico', read: r => r.base },
        { label: 'Impuestos', read: r => r.taxTotal },
        { label: 'Otros y redondeo', read: r => r.base === null || r.total === null || r.taxTotal === null ? null : r.total - r.base - r.taxTotal, color: palette[3] },
      ]}/>
    </div>
    <Trend title="Desglose de impuestos" rows={rows} series={taxes.map(name => ({label: name, read: r => r.taxes[name] ?? null}))}/>
    <Simulator bills={bills}/>
  </>
}
