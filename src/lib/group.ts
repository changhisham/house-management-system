/** Collects rows under a label, keeping row order. Labels follow `order`, then first appearance. */
export function groupRows<T>(rows: T[], label: (row: T) => string, order: string[] = []): Array<{ label: string; rows: T[] }> {
  const groups = new Map<string, T[]>()
  for (const l of order) groups.set(l, [])
  for (const r of rows) {
    const l = label(r)
    const list = groups.get(l)
    if (list) list.push(r)
    else groups.set(l, [r])
  }
  return [...groups].filter(([, r]) => r.length > 0).map(([l, r]) => ({ label: l, rows: r }))
}
