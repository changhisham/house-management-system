import { describe, expect, it } from 'vitest'
import { buildSplitPayload } from '../SplitEditor'
import type { Member } from '@/lib/types'

const members = [{ id: 'me' }, { id: 'ben' }] as Member[]
const sst = { name: 'SST', bp: 600, onTop: false }
const svc = { name: 'Service charge', bp: 1000, onTop: false }

describe('split with tax on each share', () => {
  it('adds the taxes to each custom share and totals them', () => {
    const p = buildSplitPayload(8000, members, { method: 'custom', included: { me: true, ben: true }, values: { me: '50', ben: '30' } }, [svc, sst])
    if (!p.ok) throw new Error(p.error)
    expect(p.preTax!.get('me')).toBe(5000)
    expect(p.shares.get('me')).toBe(5800) // 50 + 5 + 3
    expect(p.shares.get('ben')).toBe(3480) // 30 + 3 + 1.80
    expect(p.total).toBe(9280)
    expect(p.method).toBe('custom')
    expect(p.values).toEqual(['58.00', '34.80'])
  })

  it('still needs the custom shares to add up to the amount before tax', () => {
    const p = buildSplitPayload(9000, members, { method: 'custom', included: { me: true, ben: true }, values: { me: '50', ben: '30' } }, [sst])
    expect(p.ok).toBe(false)
  })

  it('works for equal splits too, and changes nothing without taxes', () => {
    const p = buildSplitPayload(10001, members, { method: 'equal', included: { me: true, ben: true }, values: {} }, [sst])
    if (!p.ok) throw new Error(p.error)
    expect([...p.shares.values()].reduce((a, b) => a + b)).toBe(p.total)
    const plain = buildSplitPayload(10000, members, { method: 'equal', included: { me: true, ben: true }, values: {} })
    if (!plain.ok) throw new Error(plain.error)
    expect(plain.total).toBe(10000)
    expect(plain.method).toBe('equal')
    expect(plain.preTax).toBeNull()
  })
})
