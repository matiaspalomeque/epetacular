import type { PDFDocumentLoadingTask, PDFPageProxy } from 'pdfjs-dist'
import type { Bill } from './model.ts'
import { parseBill } from './parser.ts'

type Fragment = { x: number, y: number, width: number, height: number, text: string }

function lineText(line: Fragment[]): string {
  let text = ''
  let right = -Infinity
  for (const item of line.sort((a, b) => a.x - b.x)) {
    // A label and its value may be drawn separately with no literal space.
    if (text && item.x - right > item.height * 0.15) text += ' '
    text += item.text
    right = item.x + item.width
  }
  return text
}

function sectionText(fragments: Fragment[]): string {
  // Object order in the PDF can differ from the visual order, e.g. the
  // entire left column may be drawn before the corresponding prices.
  const rows: string[] = []
  let line: Fragment[] = []
  for (const fragment of fragments.sort((a, b) => a.y - b.y)) {
    if (line.length && fragment.y - line[0]!.y > 2.5) {
      rows.push(lineText(line))
      line = []
    }
    line.push(fragment)
  }
  rows.push(lineText(line))
  return rows.join('\n')
}

async function pageText(page: PDFPageProxy): Promise<string> {
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const fragments: Fragment[] = []
  for (const item of content.items) {
    if (!('str' in item) || !item.str) continue
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
    fragments.push({ x: x!, y: y!, width: item.width, height: item.height, text: item.str })
  }
  // Meter readings next to the billing column can interrupt a two-line tax label.
  // Keep the charges and their right-aligned amounts in the same section.
  const detail = fragments.find(f => /^Detalle de Facturaci[oó]n\b/i.test(f.text.trim()))
  if (!detail) return sectionText(fragments)
  const inDetail = (f: Fragment) => f.y >= detail.y && f.x >= detail.x
  return sectionText(fragments.filter(f => !inDetail(f))) + '\n' + sectionText(fragments.filter(inDetail))
}

async function readPages(task: PDFDocumentLoadingTask, signal: AbortSignal): Promise<string> {
  const doc = await task.promise
  const pages: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    signal.throwIfAborted()
    const page = await doc.getPage(n)
    try {
      signal.throwIfAborted()
      pages.push(await pageText(page))
    } finally {
      page.cleanup()
    }
  }
  return pages.join('\n').trim()
}

export async function readPdf(file: File, signal: AbortSignal): Promise<Bill> {
  signal.throwIfAborted()
  let task: PDFDocumentLoadingTask | undefined
  let abort: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  let text: string
  let id: string
  try {
    const [pdf, bytes] = await Promise.race([
      Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), file.arrayBuffer()]),
      cancelled,
    ])
    if (typeof window !== 'undefined') {
      pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href
    }
    // Digest before getDocument transfers ownership of the buffer to the worker.
    const digest = await Promise.race([crypto.subtle.digest('SHA-256', bytes), cancelled])
    id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    signal.throwIfAborted()
    task = pdf.getDocument({
      data: new Uint8Array(bytes),
      isEvalSupported: false,
      useWorkerFetch: false,
      useSystemFonts: true,
      verbosity: pdf.VerbosityLevel.ERRORS,
    })
    text = await Promise.race([readPages(task, signal), cancelled])
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new Error('El PDF tiene contraseña. Usá una copia sin protección.')
    }
    throw new Error('No se pudo leer el PDF. Volvé a descargar la factura original de la EPE.')
  } finally {
    signal.removeEventListener('abort', abort!)
    await task?.destroy()
  }
  signal.throwIfAborted()
  if (!text) throw new Error('El PDF no tiene texto seleccionable. Si es un escaneo, usá el PDF digital de la EPE.')
  return parseBill(text, file.name, id)
}
