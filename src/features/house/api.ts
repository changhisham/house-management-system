/**
 * Notice board, remarks and maintenance. Queries live under the shared
 * ['house', householdId] key, so useHouseRpc refreshes them together with
 * chores, the calendar, reminders and comments.
 */
import { AirVent, Bug, Building2, Droplets, Lightbulb, Microwave, MessageCircleQuestion, MessageSquareHeart, MessageSquareWarning, Sofa, Wifi, Wrench, type LucideIcon } from 'lucide-react'
import { useRow, useRows } from '@/hooks/useData'
import { supabase } from '@/lib/supabase'
import type { Announcement, AnnouncementRead, IssueCategory, IssueStatus, MaintenanceIssue, Remark, RemarkKind, RemarkStatus, Responsibility } from '@/lib/types'
import { useHouseKey } from '@/features/chores/api'

// ---------- notices ----------

export function useAnnouncements() {
  const key = useHouseKey()
  return useRows<Announcement>([...key, 'announcements'], () => supabase.from('v_announcements').select('*').eq('household_id', key[1]).order('created_at', { ascending: false }), Boolean(key[1]))
}

export function useAnnouncement(id: string) {
  const key = useHouseKey()
  return useRow<Announcement>([...key, 'announcement', id], () => supabase.from('v_announcements').select('*').eq('id', id).single(), Boolean(id))
}

export function useAnnouncementReads() {
  const key = useHouseKey()
  return useRows<AnnouncementRead>([...key, 'announcement-reads'], () => supabase.from('announcement_reads').select('announcement_id,member_id,read_at').eq('household_id', key[1]), Boolean(key[1]))
}

/** Unread notices for the badge: pinned/important first. */
export function useUnreadNotices() {
  const list = useAnnouncements()
  const unread = (list.data ?? []).filter((a) => !a.read_by_me)
  return { unread, count: unread.length }
}

// ---------- remarks ----------

export const REMARK_KINDS: Record<RemarkKind, { label: string; icon: LucideIcon; color: string }> = {
  feedback: { label: 'Feedback', icon: MessageSquareHeart, color: '#2dd4bf' },
  complaint: { label: 'Complaint', icon: MessageSquareWarning, color: '#f87171' },
  suggestion: { label: 'Suggestion', icon: Lightbulb, color: '#fbbf24' },
  question: { label: 'Question', icon: MessageCircleQuestion, color: '#60a5fa' },
}
export const REMARK_KIND_OPTIONS = Object.entries(REMARK_KINDS).map(([value, k]) => ({ value, label: k.label }))

export const REMARK_STATUS_LABEL: Record<RemarkStatus, string> = { open: 'Open', discussing: 'Discussing', resolved: 'Resolved', dismissed: 'Dismissed' }

export function useRemarks() {
  const key = useHouseKey()
  return useRows<Remark>([...key, 'remarks'], () => supabase.from('v_remarks').select('*').eq('household_id', key[1]).order('created_at', { ascending: false }), Boolean(key[1]))
}

export function useRemark(id: string) {
  const key = useHouseKey()
  return useRow<Remark>([...key, 'remark', id], () => supabase.from('v_remarks').select('*').eq('id', id).single(), Boolean(id))
}

// ---------- maintenance ----------

export const ISSUE_CATEGORIES: Record<IssueCategory, { label: string; icon: LucideIcon; color: string }> = {
  plumbing: { label: 'Plumbing & water', icon: Droplets, color: '#38bdf8' },
  electrical: { label: 'Electrical & lights', icon: Lightbulb, color: '#fbbf24' },
  aircon: { label: 'Aircon & fans', icon: AirVent, color: '#22d3ee' },
  appliance: { label: 'Appliances', icon: Microwave, color: '#a78bfa' },
  furniture: { label: 'Furniture & fittings', icon: Sofa, color: '#f472b6' },
  structure: { label: 'Walls, doors & windows', icon: Building2, color: '#94a3b8' },
  pest: { label: 'Pests', icon: Bug, color: '#84cc16' },
  internet: { label: 'Internet', icon: Wifi, color: '#60a5fa' },
  other: { label: 'Other', icon: Wrench, color: '#fb923c' },
}
export const ISSUE_CATEGORY_OPTIONS = Object.entries(ISSUE_CATEGORIES).map(([value, c]) => ({ value, label: c.label }))

export const ISSUE_STATUS_LABEL: Record<IssueStatus, string> = {
  open: 'Reported',
  waiting: 'Waiting',
  scheduled: 'Scheduled',
  in_progress: 'Being fixed',
  resolved: 'Fixed',
  cancelled: 'Cancelled',
}
export const ISSUE_STATUS_TONE: Record<IssueStatus, 'amber' | 'gray' | 'blue' | 'teal' | 'green'> = {
  open: 'amber', waiting: 'gray', scheduled: 'blue', in_progress: 'teal', resolved: 'green', cancelled: 'gray',
}
export const isIssueOpen = (i: Pick<MaintenanceIssue, 'status'>) => i.status !== 'resolved' && i.status !== 'cancelled'

export const RESPONSIBILITY: Record<Responsibility, { label: string; short: string; hint: string }> = {
  landlord: { label: 'Landlord pays', short: 'Landlord', hint: 'Covered by the landlord under the tenancy' },
  household: { label: 'We pay (shared)', short: 'House', hint: 'Split between housemates as a shared expense' },
  undecided: { label: 'Not decided yet', short: 'Undecided', hint: 'Check the tenancy agreement or ask the landlord' },
}
export const RESPONSIBILITY_OPTIONS = Object.entries(RESPONSIBILITY).map(([value, r]) => ({ value, label: r.label }))

export function useIssues() {
  const key = useHouseKey()
  return useRows<MaintenanceIssue>([...key, 'maintenance'], () => supabase.from('v_maintenance').select('*').eq('household_id', key[1]).order('created_at', { ascending: false }), Boolean(key[1]))
}

export function useIssue(id: string) {
  const key = useHouseKey()
  return useRow<MaintenanceIssue>([...key, 'issue', id], () => supabase.from('v_maintenance').select('*').eq('id', id).single(), Boolean(id))
}
