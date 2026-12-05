/**
 * Chart primitives. Palette validated (lightness band, chroma, CVD and
 * normal-vision separation, contrast) against both the light and dark
 * chart surfaces, so the same hues are used in both themes. Series keep a
 * fixed hue by entity, never by rank. Every chart is single-axis, has a
 * hover tooltip, a legend for ≥2 series, and a table view.
 */
import { useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Table2, BarChart3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/common/states'
import { formatMoney } from '@/lib/money'

export const SERIES_COLORS = ['#0d9488', '#6366f1', '#d97706', '#db2777'] as const

export interface Series {
  key: string
  label: string
  color: string
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 11 }
const compactRM = (cents: number) => {
  const v = cents / 100
  if (Math.abs(v) >= 1000) return `RM${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  return `RM${v.toFixed(0)}`
}

function TooltipBox({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean
  payload?: Array<{ dataKey: string; value: number; color: string; name: string }>
  label?: string
  format: (v: number) => string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="min-w-40 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="mb-1.5 font-medium text-foreground">{label}</p>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-sm" style={{ background: p.color }} /> {p.name}
          </span>
          <span className="tabular font-medium text-foreground">{format(p.value)}</span>
        </div>
      ))}
    </div>
  )
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {series.map((s) => (
        <span key={s.key} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: s.color }} /> {s.label}
        </span>
      ))}
    </div>
  )
}

export function ChartCard({
  title,
  description,
  series,
  data,
  labelKey,
  format,
  children,
  empty,
  action,
}: {
  title: string
  description?: string
  series: Series[]
  data: Array<Record<string, string | number>>
  labelKey: string
  format: (v: number) => string
  children: ReactNode
  empty?: boolean
  action?: ReactNode
}) {
  const [asTable, setAsTable] = useState(false)
  return (
    <Card className="gap-3 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        <div className="flex items-center gap-1">
          {action}
          <Button variant="ghost" size="icon-sm" onClick={() => setAsTable((t) => !t)} aria-label={asTable ? 'Show chart' : 'Show table'} disabled={empty}>
            {asTable ? <BarChart3 /> : <Table2 />}
          </Button>
        </div>
      </div>
      <Legend series={series} />
      {empty ? (
        <EmptyState title="No data for this period" className="h-56 border-none" />
      ) : asTable ? (
        <div className="max-h-64 overflow-auto rounded-lg border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Period</th>
                {series.map((s) => (
                  <th key={s.key} className="px-2 py-1.5 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={String(row[labelKey])} className="border-t">
                  <td className="px-2 py-1.5">{row[labelKey]}</td>
                  {series.map((s) => (
                    <td key={s.key} className="tabular px-2 py-1.5 text-right">
                      {format(Number(row[s.key] ?? 0))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-56 sm:h-64">{children}</div>
      )}
    </Card>
  )
}

/** Values in cents. Grouped or stacked bars on one RM axis. */
export function MoneyBarChart({
  data,
  labelKey,
  series,
  stacked,
}: {
  data: Array<Record<string, string | number>>
  labelKey: string
  series: Series[]
  stacked?: boolean
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barGap={2} barCategoryGap="28%">
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey={labelKey} tick={axisTick} tickLine={false} axisLine={false} />
        <YAxis tick={axisTick} tickLine={false} axisLine={false} tickFormatter={compactRM} width={56} />
        <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} content={<TooltipBox format={(v) => formatMoney(v)} />} />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            fill={s.color}
            stackId={stacked ? 'a' : undefined}
            radius={stacked ? (i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]) : [4, 4, 0, 0]}
            stroke="var(--card)"
            strokeWidth={stacked ? 2 : 0}
            maxBarSize={28}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}

export function PercentLineChart({ data, labelKey, series }: { data: Array<Record<string, string | number>>; labelKey: string; series: Series[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey={labelKey} tick={axisTick} tickLine={false} axisLine={false} />
        <YAxis tick={axisTick} tickLine={false} axisLine={false} domain={[0, 100]} tickFormatter={(v) => `${v}%`} width={40} />
        <Tooltip cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }} content={<TooltipBox format={(v) => `${v}%`} />} />
        {series.map((s) => (
          <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }} activeDot={{ r: 5 }} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  )
}

/** Ranked horizontal bars for category breakdowns (cents). */
export function BreakdownList({ items }: { items: Array<{ label: string; value: number; color: string; meta?: string }> }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  const total = items.reduce((a, b) => a + b.value, 0)
  if (!items.length) return <EmptyState title="No costs in this period" className="border-none py-8" />
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.label + (i.meta ?? '')} title={`${i.label}: ${formatMoney(i.value)}`}>
          <div className="mb-1 flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="size-2 shrink-0 rounded-sm" style={{ background: i.color }} />
              <span className="truncate">{i.label}</span>
              {i.meta && <span className="text-muted-foreground">· {i.meta}</span>}
            </span>
            <span className="tabular shrink-0 font-medium">
              {formatMoney(i.value)} <span className="font-normal text-muted-foreground">({total ? Math.round((i.value / total) * 100) : 0}%)</span>
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full" style={{ width: `${(i.value / max) * 100}%`, background: i.color }} />
          </div>
        </li>
      ))}
    </ul>
  )
}
