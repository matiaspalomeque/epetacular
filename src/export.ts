import { strToU8, zipSync } from 'fflate'
import type { Bill } from './model.ts'
import { effectiveRate } from './model.ts'

type Cell = string | number | null

function pesos(cents: number | null | undefined) {
  return cents == null ? null : cents / 100
}

// Use the same columns for both formats, including concepts found only in later bills.
function table(bills: readonly Bill[], baseMonth?: string) {
  const taxes = [...new Set(bills.flatMap(b => Object.keys(b.taxes)))]
  const discounts = [...new Set(bills.flatMap(b => Object.keys(b.discounts ?? {})))]
  const tiers = [...new Set(bills.flatMap(b => b.tiers.map(t => t.name)))]
  const headers = [
    'Cuenta', 'Período', 'Factura', 'Emisión', 'Días', 'Consumo (kWh)', 'Consumo estimado por EPE', 'Promedio (kWh/día)',
    'Total (ARS)', 'Costo (ARS/kWh)', 'Importe básico (ARS)', 'Cargo fijo (ARS)',
    'Básico sin cargo fijo (ARS)', 'Impuestos identificados (ARS)', 'Otros y redondeo (ARS)',
    ...taxes.map(name => `${name} (ARS)`),
    ...tiers.map(name => `Tarifa impresa ${name} (ARS/kWh)`),
    ...tiers.map(name => `Tarifa efectiva ${name} (ARS/kWh)`),
    ...discounts.map(name => `${name} (ARS)`), 'Valores',
  ]
  const rows = bills.map((bill): Cell[] => {
    const { account, period, invoice, issued, days, kwh, estimatedByEpe, total, base, fixed } = bill
    const amounts = Object.values(bill.taxes)
    const tax = amounts.length ? amounts.reduce((a, b) => a + b, 0) : null
    const blocks = tiers.map(name => bill.tiers.find(t => t.name === name))
    return [
      account, period, invoice, issued, days, kwh,
      estimatedByEpe == null ? null : estimatedByEpe ? 'Sí' : 'No',
      kwh !== null && days !== null && days > 0 ? kwh / days : null,
      pesos(total), total !== null && kwh !== null && kwh > 0 ? total / kwh / 100 : null,
      pesos(base), pesos(fixed), base !== null && fixed !== null ? pesos(base - fixed) : null,
      pesos(tax), total !== null && base !== null && tax !== null ? pesos(total - base - tax) : null,
      ...taxes.map(name => pesos(bill.taxes[name])),
      ...blocks.map(t => t?.rate ?? null),
      ...blocks.map(t => t ? effectiveRate(t) : null),
      ...discounts.map(name => pesos(bill.discounts?.[name])),
      baseMonth ? `Ajustados por IPC a ${baseMonth}` : 'Nominales',
    ]
  })
  return { headers, rows }
}

function csvCell(value: Cell) {
  if (value === null) return ''
  if (typeof value === 'number') return String(value).replace('.', ',')
  // CSV quoting alone does not stop spreadsheet applications from evaluating formulas.
  const text = /^\s*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function toCsv(bills: readonly Bill[], baseMonth?: string): string {
  const { headers, rows } = table(bills, baseMonth)
  return '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(';')).join('\r\n')
}

function column(index: number): string {
  const prefix = Math.floor(index / 26)
  return (prefix ? column(prefix - 1) : '') + String.fromCharCode(65 + index % 26)
}

function xmlCell(value: Cell, ref: string) {
  if (value === null || value === '') return ''
  if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`
  const text = value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`
}

export function toXlsx(bills: readonly Bill[], baseMonth?: string): Uint8Array {
  const { headers, rows } = table(bills, baseMonth)
  const cols = headers.map((name, i) => {
    const width = Math.max(16, name.length + 5, name === 'Valores' ? 30 : 0)
    return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
  }).join('')
  const data = [headers, ...rows].map((row, i) => {
    const cells = row.map((v, j) => xmlCell(v, column(j) + (i + 1))).join('')
    return `<row r="${i + 1}">${cells}</row>`
  }).join('')

  const schema = 'http://schemas.openxmlformats.org'
  const sheet = `${schema}/spreadsheetml/2006/main`
  const rel = `${schema}/officeDocument/2006/relationships`
  const relationship = (type: string, target: string) => strToU8(`
    <Relationships xmlns="${schema}/package/2006/relationships">
      <Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/>
    </Relationships>`)
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  return zipSync({
    '[Content_Types].xml': strToU8(`
      <Types xmlns="${schema}/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
        <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
      </Types>`),
    '_rels/.rels': relationship('officeDocument', 'xl/workbook.xml'),
    'xl/_rels/workbook.xml.rels': relationship('worksheet', 'worksheets/sheet1.xml'),
    'xl/workbook.xml': strToU8(`
      <workbook xmlns="${sheet}" xmlns:r="${rel}">
        <sheets><sheet name="Facturas" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`),
    'xl/worksheets/sheet1.xml': strToU8(`
      <worksheet xmlns="${sheet}">
        <sheetViews><sheetView workbookViewId="0">
          <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
        </sheetView></sheetViews>
        <cols>${cols}</cols>
        <sheetData>${data}</sheetData>
        <autoFilter ref="A1:${column(headers.length - 1)}${rows.length + 1}"/>
      </worksheet>`),
  })
}
