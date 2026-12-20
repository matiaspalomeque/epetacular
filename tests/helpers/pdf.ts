// Minimal PDF 1.4 with a real cross-reference table and a WinAnsi text font.
// A form feed starts a page. A tab places the next cell in a separate column.
export function makePdf(text: string): Uint8Array<ArrayBuffer> {
  const pages = text.split('\f')
  const refs = pages.map((_, i) => (4 + i * 2) + ' 0 R')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + refs.join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  for (const page of pages) {
    const commands = ['BT /F1 10 Tf']
    for (const [line, row] of page.split(/\r?\n/).entries()) {
      // Paint the right column first so reading order must come from coordinates.
      for (const [column, cell] of [...row.split('\t').entries()].reverse()) {
        const bytes = Array.from(cell, c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
        commands.push('1 0 0 1 ' + (30 + column * 220) + ' ' + (800 - line * 14) + ' Tm <' + bytes + '> Tj')
      }
    }
    const stream = commands.join('\n') + '\nET\n'
    const content = objects.length + 2
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + content + ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
    )
  }
  let pdf = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  for (const [i, object] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n ')
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'
  }
  const start = pdf.length
  pdf += 'xref\n0 ' + offsets.length + '\n' + offsets.join('\n') + '\n'
  pdf += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n'
  return new TextEncoder().encode(pdf)
}
