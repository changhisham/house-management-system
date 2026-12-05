/**
 * Report export: CSV (native), Excel (exceljs) and PDF (jsPDF + autotable).
 * Heavy libraries are loaded on demand. Money columns are passed as
 * already-formatted strings or exact numeric strings — never recomputed.
 */
export interface ExportColumn<T> {
  header: string
  value: (row: T) => string | number | null | undefined
  /** right-align in PDF; numeric cell in Excel */
  numeric?: boolean
}

export interface ExportSpec<T> {
  filename: string
  title: string
  subtitle?: string
  columns: ExportColumn<T>[]
  rows: T[]
  /** optional totals row */
  totals?: Array<string | number | null>
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  // Neutralize spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function exportCSV<T>(spec: ExportSpec<T>) {
  const lines = [spec.columns.map((c) => csvEscape(c.header)).join(',')]
  for (const row of spec.rows) lines.push(spec.columns.map((c) => csvEscape(c.value(row))).join(','))
  if (spec.totals) lines.push(spec.totals.map(csvEscape).join(','))
  download(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${spec.filename}.csv`)
}

export async function exportExcel<T>(spec: ExportSpec<T>) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'HomeBase'
  const ws = wb.addWorksheet(spec.title.slice(0, 31))
  ws.addRow([spec.title]).font = { bold: true, size: 14 }
  if (spec.subtitle) ws.addRow([spec.subtitle]).font = { color: { argb: 'FF64748B' } }
  ws.addRow([])
  const header = ws.addRow(spec.columns.map((c) => c.header))
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }
  })
  for (const row of spec.rows) {
    ws.addRow(
      spec.columns.map((c) => {
        const v = c.value(row)
        return c.numeric && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : (v ?? '')
      }),
    )
  }
  if (spec.totals) ws.addRow(spec.totals.map((v) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v))).font = { bold: true }
  spec.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1)
    col.width = Math.max(12, c.header.length + 4)
    if (c.numeric) col.numFmt = '#,##0.00'
  })
  const buf = await wb.xlsx.writeBuffer()
  download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${spec.filename}.xlsx`)
}

export async function exportPDF<T>(spec: ExportSpec<T>) {
  const { jsPDF } = await import('jspdf')
  const { autoTable } = await import('jspdf-autotable')
  const doc = new jsPDF({ orientation: spec.columns.length > 6 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' })
  doc.setFontSize(16)
  doc.text(spec.title, 40, 48)
  doc.setFontSize(10)
  doc.setTextColor(100)
  doc.text(spec.subtitle ?? '', 40, 66)
  doc.text(`Generated ${new Date().toLocaleString('en-MY')} · HomeBase`, 40, spec.subtitle ? 80 : 66)
  autoTable(doc, {
    startY: spec.subtitle ? 96 : 82,
    head: [spec.columns.map((c) => c.header)],
    body: spec.rows.map((r) => spec.columns.map((c) => String(c.value(r) ?? ''))),
    foot: spec.totals ? [spec.totals.map((v) => String(v ?? ''))] : undefined,
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [15, 118, 110] },
    footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
    columnStyles: Object.fromEntries(spec.columns.map((c, i) => [i, c.numeric ? { halign: 'right' } : {}])),
  })
  doc.save(`${spec.filename}.pdf`)
}
