import { useState } from 'react'
import { ChartNoAxesColumn, Table2 } from 'lucide-react'
import type { Comparison, Row } from './analytics.ts'
import { dateLabel, money, num, periodLabel, signed } from './format.ts'

export const palette = ['#00376e', '#0072a6', '#43a4cd', '#6e7692', '#006d69', '#786292', '#a97929']
const compact = new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 })
const short = (row: Row) => row.period ? row.period.slice(-1) + '°/' + row.period.slice(2, 4) : dateLabel(row.issued).slice(3)
export const label = (row: Row) => row.period ? periodLabel(row.period) : dateLabel(row.issued)
interface Series { label: string, read: (row: Row) => number | null, color?: string }
interface TrendProps {
  title: string
  rows: Row[]
  series: Series[]
  unit?: string
  bars?: boolean
  precision?: boolean
}

// A shared set of observations drives the visual, its keyboard targets, and the data table.
export function Trend({ title, rows, series, bars, unit, precision }: TrendProps) {
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const data = series.map(s => rows.map(s.read))
  const values = data.flat().filter((v): v is number => v !== null)
  const format = (v: number | null) => v === null ? '—' : unit ? num(v) + ' ' + unit :
    precision ? '$ ' + (v / 100).toLocaleString('es-AR', { maximumFractionDigits: 6 }) : money(v)
  const lo = Math.min(0, ...values)
  const hi = Math.max(0, ...values) || (lo === 0 ? 1 : 0)
  const n = rows.length
  const pct = (v: number) => (v - lo) / (hi - lo) * 100
  const stride = Math.max(1, Math.ceil(n / 6))
  const col = (j: number) => series[j]!.color ?? palette[j % palette.length]!
  const active = hover !== null && rows[hover] ? hover : null
  const rowLabel = (row: Row) => unit?.startsWith('kWh') && row.estimatedByEpe
    ? label(row) + ' · Consumo estimado por EPE' : label(row)
  return <section className="panel trend">
    <div className="panel-head">
      <h2>{title}</h2>
      {values.length > 0 && <button className="icon" type="button" onClick={() => setTable(!table)}
        title={table ? 'Ver gráfico' : 'Ver tabla'} aria-label={(table ? 'Ver gráfico de ' : 'Ver tabla de ') + title}>
        {table ? <ChartNoAxesColumn/> : <Table2/>}
      </button>}
    </div>
    {!values.length ? <p className="muted">Faltan datos en las facturas seleccionadas.</p> : table ?
      <div className="table-scroll" tabIndex={0}><table>
        <thead><tr><th>Período</th>{series.map(s => <th key={s.label}>{s.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.id}><td>{rowLabel(r)}</td>
          {series.map((s, j) => <td key={s.label}>{format(data[j]![i]!)}</td>)}</tr>)}</tbody>
      </table></div> :
      <>
        {series.length > 1 && <div className="legend">{series.map((s,j) => <span key={s.label}><i style={{background: col(j)}}/>{s.label}</span>)}</div>}
        <div className="plot" onPointerLeave={() => setHover(null)}>
          {[0, 1, 2, 3, 4].map(i => {
            const tick = lo + (hi - lo) * i / 4
            return <div key={i} className="gridline" style={{bottom: i * 25 + '%'}}>
              <span>{!unit ? '$' + compact.format(tick / 100) :
                Math.abs(tick) >= 10000 ? compact.format(tick) : num(tick)}</span></div>
          })}
          {!bars && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {data.map((line, j) => <path key={j} d={line.map((v, i) => v === null ? '' :
              (line[i - 1] == null ? 'M' : 'L') + (i + 0.5) / n * 100 + ' ' + (100 - pct(v))).join(' ')}
              fill="none" stroke={col(j)} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>)}
          </svg>}
          {rows.map((row,i) => <button key={row.id} className={'sample' + (i === active ? ' focus' : '')}
            onPointerEnter={() => setHover(i)} onClick={() => setHover(i)} onFocus={() => setHover(i)}
            onBlur={() => setHover(null)} onKeyDown={event => { if (event.key === 'Escape') setHover(null) }}
            aria-label={rowLabel(row) + '. ' + series.map((s, j) => s.label + ' ' + format(data[j]![i]!)).join(', ')}>
            {data.map((line, j) => {
              const v = line[i]
              return v == null ? null : <span key={j} className={bars ? 'bar' : 'dot'} style={bars ? {
                bottom: pct(Math.min(0, v)) + '%', height: v === 0 ? '2px' : Math.abs(pct(v) - pct(0)) + '%',
                background: i === n - 1 ? palette[0] : (row.period.endsWith('-1') || row.period.endsWith('-6')) ? '#66afd5' : '#006397',
              } : {bottom: pct(v) + '%', background: col(j)}}/>
            })}
            {(n - i - 1) % stride === 0 &&
              <small className={n > 4 && (n - i - 1) % (2 * stride) !== 0 ? 'extra-tick' : undefined}>{short(row)}</small>}
          </button>)}
          {active !== null && <div className="tooltip" style={active >= n / 2 ? {left: 0} : {right: 0}}>
            <strong>{rowLabel(rows[active]!)}</strong>
            {series.map((s,j) => <div key={s.label}>{s.label} <b>{format(data[j]![active]!)}</b></div>)}
          </div>}
        </div>
      </>}
  </section>
}

export function Waterfall({ current, comparison }: { current: Row, comparison: Comparison }) {
  const { previous, parts, note } = comparison
  if (previous?.total == null || current.total === null) return <p className="muted">{note}</p>
  let running = previous.total
  const bars = [
    { name: label(previous), from: 0, to: running, total: true },
    ...parts.map(p => {
      const from = running
      running += p.amount
      return { name: p.label, from, to: running, total: false }
    }),
    { name: label(current), from: 0, to: current.total, total: true },
  ]
  const low = Math.min(0, ...bars.map(b => b.to))
  const range = (Math.max(0, ...bars.map(b => b.to)) - low) || 1
  return <>
    <div className="waterfall">{bars.map((b, i) =>
      <div className={b.total ? 'bridge total-row' : 'bridge'} key={i}>
        <span>{b.name}</span>
        <div aria-hidden="true"><i className={b.total ? 'whole' : b.to < b.from ? 'minus' : 'plus'} style={{
          left: (Math.min(b.from,b.to) - low) * 100 / range + '%', width: Math.abs(b.to-b.from) * 100 / range + '%',
        }}/>
          {i < bars.length - 1 && <em style={{left: (b.to-low) * 100 / range + '%'}}/>}
        </div>
        <strong>{b.total ? money(b.to) : signed(b.to-b.from)}</strong>
      </div>)}</div>
    <details><summary>Cómo se calcula</summary><p>{note}</p></details>
  </>
}
