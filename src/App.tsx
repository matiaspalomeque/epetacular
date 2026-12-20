import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChartColumn, CircleHelp, Database, Files, LayoutDashboard, LockKeyhole, Plus, ShieldCheck, Upload, X, Zap } from 'lucide-react'
import { Dashboard } from './Dashboard.tsx'
import type { Tab } from './Dashboard.tsx'
import { InvoiceEditor, InvoiceList, Modal } from './Invoices.tsx'
import { example } from './demo.ts'
import { classify, emptyBill, historyStore, mergeBills } from './library.ts'
import { readPdf } from './pdf.ts'
import type { Bill, Cpi } from './model.ts'
import { money, num, periodLabel } from './format.ts'

const pages = { Resumen: LayoutDashboard, Consumo: Zap, Costos: ChartColumn, Facturas: Files }
const logo = <img className="logo" src="./logo.png" width="1188" height="263" alt="EPEtacular"/>
type Dialog = 'help' | 'history' | 'clear' | { edit: Bill } | { remove: Bill }

function Preview({ open, disabled }: { open: () => void, disabled: boolean }) {
  const recent = example.slice(-6)
  const last = recent.at(-1)!
  return <section className="preview panel">
    <div>
      <h2>Explorá un ejemplo</h2>
      <p>Probá el análisis con 16 facturas ficticias. Compará bimestres y descubrí por qué cambió el total.</p>
      <button className="text-btn" disabled={disabled} onClick={open}>Ver ejemplo <ArrowRight/></button>
    </div>
    <div className="preview-chart" aria-hidden="true">
      <div><span>Consumo por bimestre</span><strong>{num(last.kwh)} kWh</strong></div>
      <div className="spark">{recent.map(b => <span key={b.id} style={{height: (b.kwh! / 610 * 100) + '%'}}>
        <small>{b.period.slice(-1)}°/{b.period.slice(2,4)}</small></span>)}</div>
    </div>
  </section>
}

export function App() {
  const [bills, setBills] = useState<Bill[]>([])
  const [demo, setDemo] = useState(false)
  const [history, setHistory] = useState(false)
  const [ready, setReady] = useState(false)
  const [cpi, setCpi] = useState<Cpi>({})
  const [tab, setTab] = useState<Tab>('Resumen')
  const [selected, setSelected] = useState('')
  const [batchId, setBatchId] = useState(0)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [dragging, setDragging] = useState(false)
  const [progress, setProgress] = useState('')
  const [notices, setNotices] = useState<string[]>([])
  const [storageError, setStorageError] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)
  const queue = useRef(Promise.resolve())
  const entries = classify(bills)
  const account = bills.find(b => b.account === selected)?.account ?? bills[0]?.account ?? ''
  const hasData = bills.length > 0
  const busy = !!progress || saving || !ready

  useEffect(() => {
    fetch('./cpi.json').then(res => res.json()).then(data => {
      if (data && typeof data === 'object') setCpi(data)
    }).catch(() => setCpi({}))
    historyStore('read').then(saved => {
      if (saved) {
        setHistory(true)
        setBills(saved)
        setSelected(saved[0]?.account ?? '')
      }
    }).catch(() => setStorageError('El historial local no está disponible. Podés usar la aplicación sin guardar las facturas.'))
      .finally(() => setReady(true))
  }, [])

  const close = () => setDialog(null)
  const pick = () => input.current?.click()
  function go(next: Tab) {
    setTab(next)
    window.scrollTo({top: 0})
  }

  function persist(next: Bill[], clear = false) {
    setSaving(true)
    const result = queue.current.then(async () => {
      await historyStore(clear ? 'clear' : 'write', next)
      setStorageError('')
    })
    queue.current = result.catch(() => {
      setStorageError(clear ? 'No se pudo borrar el historial del navegador. Volvé a intentarlo.' :
        'No se pudieron guardar los cambios en este dispositivo. Exportá los datos antes de salir.')
    }).finally(() => setSaving(false))
    return result
  }

  function update(next: Bill[], isDemo = demo) {
    setBills(next)
    setDemo(isDemo && next.length > 0)
    if (history && !isDemo) void persist(next)
    if (!next.length) {
      setSelected('')
      setNotices([])
      go('Resumen')
    }
    close()
  }

  async function toggleHistory() {
    try {
      await persist(bills, history)
      setHistory(!history)
      close()
    } catch { close() }
  }

  async function upload(files: File[]) {
    if (controller.current || busy || !files.length) return
    const batch = new AbortController()
    controller.current = batch
    const errors: string[] = []
    const imported: Bill[] = []
    setNotices([])
    try {
      for (const [index, file] of files.entries()) {
        if (!/\.pdf$/i.test(file.name)) { errors.push(file.name + ' no es un PDF.'); continue }
        setProgress('Procesando ' + (index + 1) + ' de ' + files.length + ' · ' + file.name)
        try {
          imported.push(await readPdf(file, batch.signal))
        } catch (e) {
          if (batch.signal.aborted) return
          errors.push(file.name + ' — ' + (e instanceof Error ? e.message : 'Error de lectura.'))
        }
      }
      if (batch.signal.aborted) return
      const previous = demo ? [] : bills
      const { bills: next, skipped, refreshed } = mergeBills(previous, imported)
      const firstNew = next[previous.length] ?? refreshed[0]
      if (firstNew) {
        update(next, false)
        setSelected(firstNew.account)
        setBatchId(id => id + 1)
        go(classify(next).some(e => e.included && e.bill.account === firstNew.account) ? 'Resumen' : 'Facturas')
      }
      setNotices([...errors, ...refreshed.map(b => 'Lectura actualizada · ' + b.filename),
        ...skipped.map(file => 'Factura duplicada omitida · ' + file)])
    } finally {
      if (controller.current === batch) {
        controller.current = null
        setProgress('')
      }
    }
  }

  function save(bill: Bill) {
    const before = bills.find(b => b.id === bill.id)
    const leavingDemo = demo && !before
    const others = leavingDemo ? [] : bills.filter(b => b.id !== bill.id)
    const repeatedNumber = bill.invoice && bill.invoice !== before?.invoice &&
      others.some(b => b.invoice === bill.invoice && b.account === bill.account)
    if (repeatedNumber || mergeBills(others, [bill]).skipped.length) return 'Esa factura ya está cargada. Revisá el número y el suministro.'
    if (!before || before.issued !== bill.issued) setBatchId(id => id + 1)
    update([...others,bill], demo && !leavingDemo)
    setSelected(bill.account)
    if (!hasData || leavingDemo) go('Resumen')
  }
  const manual = () => setDialog({edit:{ ...emptyBill(crypto.randomUUID()), account: demo ? '' : account }})
  const historyButton = <button className="history" disabled={busy || demo} onClick={() => setDialog('history')}>
    <Database/> Historial local <span className={history ? 'on' : ''}>{history ? 'Activo' : 'Inactivo'}</span>
  </button>
  const helpButton = <button className="icon" aria-label="Cómo funciona" title="Cómo funciona" onClick={() => setDialog('help')}><CircleHelp/></button>
  return <div className={'app' + (!hasData ? ' landing' : '')}
    onDragOver={e => {e.preventDefault(); if (!busy && !dialog) setDragging(true)}}
    onDragLeave={e => {if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)}}
    onDrop={e => {e.preventDefault(); setDragging(false); if (!dialog) void upload(Array.from(e.dataTransfer.files))}}>
    <input hidden ref={input} aria-label="Facturas PDF" type="file" multiple accept=".pdf,application/pdf" disabled={busy}
      onChange={e => {void upload(Array.from(e.target.files ?? [])); e.target.value = ''}}/>
    {hasData && <header>
      <div className="masthead">
        {logo}
        <div className="row">{!demo && historyButton}{helpButton}
          <button className="white" disabled={busy} onClick={pick}><Plus/> Agregar PDF</button>
        </div>
      </div>
      <nav aria-label="Análisis de facturas">
        {(Object.keys(pages) as Tab[]).map(key => {
          const Icon = pages[key]
          return <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)}>
            <Icon/>{key}
          </button>
        })}
      </nav>
    </header>}
    <main>
      {demo && <div className="demo-banner"><span>Datos de ejemplo · Las modificaciones no se guardan.</span>
        <button className="text-btn" disabled={busy} onClick={() => update([])}>Salir del ejemplo <X/></button>
      </div>}
      {progress && <div className="notice progress" role="status"><span>{progress}</span>
        <button className="text-btn" onClick={() => controller.current?.abort()}>Cancelar lote</button></div>}
      {notices.length > 0 && <div className="notice warn" role="status">
        <ul>{notices.map((s,i) => <li key={i}>{s}</li>)}</ul>
        <button aria-label="Descartar avisos" className="icon" onClick={() => setNotices([])}><X/></button>
      </div>}
      {storageError && <p className="notice warn" role="alert">{storageError}</p>}
      {!ready ? <p role="status">Cargando…</p> : !hasData ? <>
        <section className={'dropzone' + (dragging ? ' over' : '')} onClick={e => {
          if (!(e.target as Element).closest('button')) pick()
        }}>
          {logo}
          <h1>{dragging ? 'Soltá tus facturas acá' : 'Analizá tus facturas de luz'}</h1>
          <p>Arrastrá acá los PDF de la EPE de Santa Fe o seleccionalos desde tu dispositivo.</p>
          <button className="white" disabled={busy} onClick={pick}><Upload/> Seleccionar facturas</button>
          <button className="text-btn" disabled={busy} onClick={manual}>Cargar a mano</button>
        </section>
        <div className="privacy"><LockKeyhole/> Las facturas se procesan en tu navegador. Los PDF nunca salen de tu dispositivo.</div>
        <Preview disabled={busy} open={() => {update(example, true); setSelected('Ejemplo'); go('Resumen')}}/>
        <div className="landing-tools">{historyButton}<button className="text-btn" onClick={() => setDialog('help')}><CircleHelp/> Cómo funciona</button></div>
      </> : <>
        <div hidden={tab === 'Facturas'}>
          <Dashboard key={batchId + '-' + account} entries={entries} tab={tab === 'Facturas' ? 'Resumen' : tab} account={account} choose={setSelected} cpi={cpi} go={go}/>
        </div>
        {tab === 'Facturas' && <InvoiceList entries={entries} edit={bill => setDialog({edit: bill})} remove={bill => setDialog({remove: bill})}
          manual={manual} reset={() => setDialog('clear')} disabled={busy}/>}
        <footer><span><ShieldCheck/> Análisis local en tu dispositivo</span>
          {!demo && historyButton}<button className="text-btn" onClick={() => setDialog('help')}>Ayuda</button></footer>
      </>}
    </main>
    {hasData && dragging && <div className="drag-screen"><Upload/>Soltá los PDF para agregarlos</div>}
    {dialog === 'help' && <Modal title="Cómo funciona EPEtacular" close={close}>
      <p>Elegí uno o varios PDF digitales de la Empresa Provincial de la Energía de Santa Fe. Si tenés un escaneo o una factura en papel, podés cargar los datos a mano.</p>
      <h3>Revisá las lecturas</h3>
      <p>En Facturas podés corregir los datos. Una factura verificada tiene importes y consumos que coinciden entre sí, incluidas las bonificaciones sobre el básico. Esto no certifica la liquidación de la EPE.</p>
      <p>Si todos los tramos muestran un mismo ajuste por kWh o porcentual, te avisamos y usamos el precio efectivo de cada tramo. Podés compararlo con la tarifa impresa en Facturas.</p>
      <p>Las facturas con observaciones aportan solo sus datos disponibles. Los guiones indican valores desconocidos. Si falta la fecha o el total, o hay un bimestre en conflicto, la factura queda fuera del análisis.</p>
      <h3>Compará los períodos</h3>
      <p>Elegí un suministro y filtrá por fecha de emisión. En Resumen se compara la última factura del rango con el bimestre anterior o el mismo del año previo. En Costos podés probar otras cantidades de kWh.</p>
      <p>Los datos se descartan al cerrar o recargar la página, salvo que actives el historial local.</p>
    </Modal>}
    {dialog === 'history' && <Modal title="Historial local" close={close}>
      <p>{history ? 'Si lo desactivás, se borrará la copia guardada en este navegador. Las facturas actuales seguirán en pantalla hasta que salgas.' :
        'Al activarlo, las facturas actuales y futuras se recordarán en este navegador. Evitá activarlo en un dispositivo compartido.'}</p>
      <p>Se guardan los importes, las fechas, los consumos y los números de suministro y factura. Los PDF y los nombres originales de los archivos no se guardan.</p>
      <div className="modal-actions"><button className="secondary" onClick={close}>Cancelar</button>
        <button className="primary" disabled={saving} onClick={() => void toggleHistory()}>{history ? 'Desactivar y borrar historial' : 'Activar historial'}</button></div>
    </Modal>}
    {dialog && typeof dialog === 'object' && 'edit' in dialog &&
      <InvoiceEditor bill={dialog.edit} issues={entries.find(e => e.bill.id === dialog.edit.id)?.issues ??
        (demo ? ['Al guardar, saldrás del ejemplo y se analizará solo tu factura.'] : [])} close={close} save={save}/>}
    {(dialog === 'clear' || (dialog && typeof dialog === 'object' && 'remove' in dialog)) &&
      <Modal title={dialog === 'clear' ? '¿Eliminar todas las facturas?' : '¿Eliminar esta factura?'} close={close}>
        <p>{dialog === 'clear' ? 'Vas a quitar las ' + bills.length + ' facturas de todos los suministros.' :
          periodLabel(dialog.remove.period) + ' · ' + money(dialog.remove.total) + ' · ' + dialog.remove.filename}</p>
        {history && !demo && <p>También se eliminarán los registros correspondientes del historial local.</p>}
        <div className="modal-actions"><button className="secondary" onClick={close}>Cancelar</button>
          <button className="primary delete" onClick={() => update(dialog === 'clear' ? [] : bills.filter(b => b.id !== dialog.remove.id))}>Eliminar</button></div>
      </Modal>}
  </div>
}
