/** Excel export of a report. exceljs is loaded only when someone clicks Export. */
import { fromCents } from '@/lib/money'
import type { ChoreSummary, CostSummary, MemberSummary, Range, TransferSummary } from '@/lib/reports'

export interface ReportExport {
  house: string
  range: Range
  rangeLabel: string
  costs: CostSummary
  members: MemberSummary[]
  transfers: TransferSummary
  chores: ChoreSummary
  name: (memberId: string | null | undefined) => string
  areaLabel: (category: string) => string
}

const RM = '"RM" #,##0.00'

export async function exportReportXlsx(r: ReportExport) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'HomeBase'
  wb.created = new Date()
  const money = (c: number) => Number(fromCents(c))
  const sheet = (name: string, columns: Array<{ header: string; key: string; width?: number; money?: boolean }>, rows: Array<Record<string, unknown>>) => {
    const ws = wb.addWorksheet(name)
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18, style: c.money ? { numFmt: RM } : undefined }))
    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
    rows.forEach((row) => ws.addRow(row))
    return ws
  }

  const summary = wb.addWorksheet('Summary')
  summary.columns = [{ width: 34 }, { width: 22 }]
  const add = (k: string, v: string | number, isMoney = false) => {
    const row = summary.addRow([k, v])
    if (isMoney) row.getCell(2).numFmt = RM
  }
  summary.addRow([`${r.house}: household report`]).font = { bold: true, size: 14 }
  add('Period', r.rangeLabel)
  add('From', r.range.start)
  add('To', r.range.end)
  summary.addRow([])
  add('Total house spending', money(r.costs.totalCents), true)
  add('Rent', money(r.costs.byKind.rent), true)
  add('Bills & utilities', money(r.costs.byKind.bill), true)
  add('Shared expenses', money(r.costs.byKind.expense), true)
  summary.addRow([])
  add('Repayments between housemates (not spending)', money(r.transfers.totalCents), true)
  add('Chores done', r.chores.totalDone)
  add('Done on time', r.chores.onTimeRate === null ? '—' : `${r.chores.onTimeRate}%`)

  sheet('Monthly', [{ header: 'Month', key: 'month', width: 12 }, { header: 'Rent', key: 'rent', money: true }, { header: 'Bills', key: 'bill', money: true }, { header: 'Shared expenses', key: 'expense', money: true }, { header: 'Total', key: 'total', money: true }],
    r.costs.byMonth.map((m) => ({ month: m.month.slice(0, 7), rent: money(m.rent), bill: money(m.bill), expense: money(m.expense), total: money(m.total) })))
  sheet('Categories', [{ header: 'Category', key: 'label', width: 28 }, { header: 'Items', key: 'count', width: 8 }, { header: 'Amount', key: 'cents', money: true }],
    r.costs.byCategory.map((c) => ({ label: c.label, count: c.count, cents: money(c.cents) })))
  sheet('Costs', [{ header: 'Date', key: 'date', width: 12 }, { header: 'Type', key: 'kind', width: 10 }, { header: 'What', key: 'title', width: 34 }, { header: 'Category', key: 'cat', width: 24 }, { header: 'Amount', key: 'amount', money: true }],
    [...r.costs.lines].sort((a, b) => a.spent_on.localeCompare(b.spent_on)).map((l) => ({ date: l.spent_on, kind: l.kind, title: l.title, cat: l.category_name, amount: Number(l.amount) })))
  sheet('Housemates', [{ header: 'Housemate', key: 'name', width: 22 }, { header: 'Share of costs', key: 'share', money: true }, { header: 'Paid upfront', key: 'paid', money: true }, { header: 'Paid minus share', key: 'diff', money: true }],
    r.members.map((m) => ({ name: r.name(m.memberId), share: money(m.shareCents), paid: money(m.paidCents), diff: money(m.diffCents) })))
  sheet('Repayments', [{ header: 'Date', key: 'date', width: 12 }, { header: 'From', key: 'from', width: 18 }, { header: 'To', key: 'to', width: 18 }, { header: 'Method', key: 'method', width: 16 }, { header: 'Amount', key: 'amount', money: true }, { header: 'Note', key: 'note', width: 30 }],
    r.transfers.rows.map((t) => ({ date: t.transferred_on, from: r.name(t.from_member_id), to: r.name(t.to_member_id), method: t.method, amount: Number(t.amount), note: t.note ?? t.reference ?? '' })))
  sheet('Chores', [{ header: 'Housemate', key: 'name', width: 22 }, { header: 'Done', key: 'done', width: 8 }, { header: 'On time', key: 'onTime', width: 9 }, { header: 'Late', key: 'late', width: 8 }, { header: 'Covered for others', key: 'covered', width: 18 }, { header: 'Skipped', key: 'skipped', width: 9 }, { header: 'Overdue now', key: 'overdueNow', width: 12 }],
    r.chores.members.map((m) => ({ name: r.name(m.memberId), ...m })))

  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${r.house.replace(/[^\w-]+/g, '-').toLowerCase()}-report-${r.range.start}-to-${r.range.end}.xlsx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
