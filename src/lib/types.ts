/** NUMERIC values arrive from PostgREST as strings (or numbers); never do float math on them — use toCents(). */
export type Numeric = string | number

export interface Profile {
  id: string
  email: string
  full_name: string | null
  display_name: string | null
  phone: string | null
  avatar_path: string | null
  created_at: string
}

export interface Household {
  id: string
  name: string
  address: string | null
  currency: string
  created_at: string
}

export interface HouseholdSettings {
  household_id: string
  rent_due_day: number
  default_split_method: SplitMethodName
  reminder_days_before: number
  week_starts_on: number
  chore_reminder_days: number
  auto_rent: boolean
  rent_collector_member_id: string | null
}

export interface Member {
  id: string
  household_id: string
  user_id: string
  role: 'owner' | 'member'
  status: 'active' | 'left'
  default_rent_contribution: Numeric
  sort_order: number
  color: string
  joined_at: string
  left_at: string | null
  notification_prefs?: NotificationPrefs
  profile: Pick<Profile, 'id' | 'email' | 'full_name' | 'display_name' | 'phone'> | null
}

export interface Invitation {
  id: string
  household_id: string
  email: string
  role: string
  expires_at: string
  invited_by: string | null
  accepted_at: string | null
  revoked_at: string | null
  created_at: string
}

export type SplitMethodName = 'equal' | 'percentage' | 'custom'

export interface Category {
  id: string
  household_id: string
  name: string
  icon: string
  color: string
  is_archived: boolean
  sort_order: number
}

export interface SplitRow {
  id: string
  member_id: string
  share_amount: Numeric
  percent_bp: number | null
}

export interface Bill {
  id: string
  household_id: string
  category_id: string
  title: string
  provider: string | null
  amount: Numeric
  billing_start: string | null
  billing_end: string | null
  due_date: string | null
  split_method: SplitMethodName
  status: 'unpaid' | 'paid' | 'void'
  paid_by_member_id: string | null
  paid_on: string | null
  payment_method: string | null
  payment_reference: string | null
  notes: string | null
  voided_at: string | null
  void_reason: string | null
  created_by: string | null
  created_at: string
  category_name: string
  category_icon: string
  category_color: string
  owed_to_payer: Numeric
  outstanding_to_payer: Numeric
}

export interface Expense {
  id: string
  household_id: string
  category_id: string
  description: string
  merchant: string | null
  amount: Numeric
  spent_on: string
  paid_by_member_id: string
  split_method: SplitMethodName
  status: 'recorded' | 'void'
  notes: string | null
  voided_at: string | null
  void_reason: string | null
  created_by: string | null
  created_at: string
  category_name: string
  category_icon: string
  category_color: string
  owed_to_payer: Numeric
  outstanding_to_payer: Numeric
}

export type RentStatus = 'open' | 'collecting' | 'collected' | 'landlord_paid' | 'settled' | 'void'

export interface RentPeriod {
  id: string
  household_id: string
  period_month: string
  total_rent: Numeric
  due_date: string
  collector_member_id: string
  notes: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  contributions_total: Numeric
  contributions_collected: Numeric
  contributions_outstanding: Numeric
  landlord_paid: Numeric
  landlord_remaining: Numeric
  last_paid_on: string | null
  status: RentStatus
}

export interface RentContribution {
  id: string
  rent_period_id: string
  member_id: string
  amount: Numeric
  is_collector: boolean
  obligation_id: string | null
  paid: Numeric
  outstanding: Numeric
}

export interface RentPayment {
  id: string
  rent_period_id: string
  paid_by_member_id: string
  amount: Numeric
  paid_on: string
  method: string
  reference: string | null
  notes: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
}

export type ObligationSource = 'bill' | 'expense' | 'rent' | 'rent_fronted' | 'adjustment'

export interface Obligation {
  id: string
  household_id: string
  source_type: ObligationSource
  source_id: string
  debtor_member_id: string
  creditor_member_id: string
  amount: Numeric
  due_date: string | null
  description: string
  reversed_at: string | null
  reversal_reason: string | null
  created_at: string
  allocated: Numeric
  outstanding: Numeric
  status: 'open' | 'partial' | 'settled' | 'reversed'
}

export interface Transfer {
  id: string
  household_id: string
  from_member_id: string
  to_member_id: string
  amount: Numeric
  transferred_on: string
  method: string
  reference: string | null
  note: string | null
  offset_group: string | null
  reversed_at: string | null
  reversal_reason: string | null
  created_by: string | null
  created_at: string
  allocated: Numeric
  unallocated: Numeric
}

export interface Allocation {
  id: string
  transfer_id: string
  obligation_id: string
  amount: Numeric
  kind: 'allocate' | 'release'
  created_at: string
}

export interface Adjustment {
  id: string
  debtor_member_id: string
  creditor_member_id: string
  amount: Numeric
  reason: string
  adjusted_on: string
  reversed_at: string | null
  reversal_reason: string | null
  created_by: string | null
  created_at: string
}

export interface PairBalance {
  household_id: string
  debtor_member_id: string
  creditor_member_id: string
  amount: Numeric
}

export interface MemberBalance {
  household_id: string
  member_id: string
  status: string
  owed_to_member: Numeric
  member_owes: Numeric
  net: Numeric
  gross_owed_to_member: Numeric
  gross_member_owes: Numeric
  paid_for_household: Numeric
}

export interface ActivityLog {
  id: string
  household_id: string
  actor_id: string | null
  entity_type: string
  entity_id: string | null
  action: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  created_at: string
}

export interface DocumentRow {
  id: string
  household_id: string
  title: string
  category: string
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number
  entity_type: string | null
  entity_id: string | null
  uploaded_by: string | null
  expires_on: string | null
  notes: string | null
  created_at: string
}

// ---------- Phase 3: chores, events, comments ----------

export type ChoreCategory = 'kitchen' | 'bathroom' | 'living_room' | 'garbage' | 'floor' | 'laundry' | 'other'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'
export type ChoreStatus = 'todo' | 'in_progress' | 'done' | 'skipped' | 'cancelled'

export interface Chore {
  id: string
  household_id: string
  rotation_id: string | null
  occurrence_seq: number | null
  title: string
  description: string | null
  category: ChoreCategory
  priority: Priority
  /** First day of a whole-week (or whole-month) turn; null for one-day chores. */
  starts_on: string | null
  due_date: string | null
  assigned_member_id: string | null
  rotation_member_id: string | null
  status: ChoreStatus
  status_note: string | null
  completed_at: string | null
  completed_by_member_id: string | null
  remind_days_before: number | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface ChoreRotation {
  id: string
  household_id: string
  title: string
  description: string | null
  category: ChoreCategory
  priority: Priority
  frequency: 'daily' | 'weekly' | 'monthly'
  interval_count: number
  anchor_date: string
  anchor_seq: number
  generated_count: number
  member_order: string[]
  next_index: number
  remind_days_before: number | null
  is_active: boolean
  turn_length: 'day' | 'period'
  created_by: string | null
  created_at: string
  next_due: string | null
  next_member_id: string | null
  /** Who's on duty right now, for whole-period rotations. */
  current_member_id: string | null
  current_until: string | null
  open_turns: number
  done_turns: number
  last_done_at: string | null
}

export type EventCategory = 'gathering' | 'visitor' | 'landlord' | 'maintenance' | 'inspection' | 'reminder' | 'other'

export interface HouseEvent {
  id: string
  household_id: string
  title: string
  description: string | null
  location: string | null
  category: EventCategory
  start_at: string
  end_at: string
  all_day: boolean
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  recurrence_interval: number
  recurrence_until: string | null
  remind_minutes_before: number | null
  created_by_member_id: string | null
  created_at: string
}

export interface Comment {
  id: string
  household_id: string
  target_type: 'chore' | 'house_event' | 'announcement' | 'remark' | 'maintenance'
  target_id: string
  parent_id: string | null
  author_member_id: string | null
  body: string
  edited_at: string | null
  deleted_at: string | null
  created_at: string
}

// ---------- Phase 4: notices, remarks, maintenance ----------

export interface Announcement {
  id: string
  household_id: string
  author_member_id: string | null
  title: string
  body: string
  is_important: boolean
  pinned_at: string | null
  pinned_by_member_id: string | null
  edited_at: string | null
  created_at: string
  read_count: number
  member_count: number
  read_by_me: boolean
  comment_count: number
}

export interface AnnouncementRead {
  announcement_id: string
  member_id: string
  read_at: string
}

export type RemarkKind = 'feedback' | 'complaint' | 'suggestion' | 'question'
export type RemarkStatus = 'open' | 'discussing' | 'resolved' | 'dismissed'

export interface Remark {
  id: string
  household_id: string
  author_member_id: string | null
  kind: RemarkKind
  title: string
  body: string | null
  status: RemarkStatus
  resolution: string | null
  resolved_at: string | null
  resolved_by_member_id: string | null
  converted_to_type: 'chore' | 'maintenance' | null
  converted_to_id: string | null
  edited_at: string | null
  created_at: string
  comment_count: number
}

export type IssueCategory = 'plumbing' | 'electrical' | 'aircon' | 'appliance' | 'furniture' | 'structure' | 'pest' | 'internet' | 'other'
export type IssueStatus = 'open' | 'waiting' | 'scheduled' | 'in_progress' | 'resolved' | 'cancelled'
export type Responsibility = 'landlord' | 'household' | 'undecided'

export interface MaintenanceIssue {
  id: string
  household_id: string
  title: string
  description: string | null
  category: IssueCategory
  location: string | null
  priority: Priority
  status: IssueStatus
  responsibility: Responsibility
  assigned_member_id: string | null
  contractor_name: string | null
  contractor_phone: string | null
  scheduled_for: string | null
  estimated_cost: Numeric | null
  actual_cost: Numeric | null
  expense_id: string | null
  expense_status: 'recorded' | 'void' | null
  status_note: string | null
  resolved_at: string | null
  reported_by_member_id: string | null
  source_remark_id: string | null
  inventory_item_id: string | null
  created_at: string
  updated_at: string
  comment_count: number
}

// ---------- Phase 5: inventory, reports ----------

export type ItemCategory = 'kitchen' | 'appliance' | 'furniture' | 'electronics' | 'cleaning' | 'bathroom' | 'decor' | 'other'
export type ItemCondition = 'new' | 'good' | 'fair' | 'poor' | 'broken'
export type Ownership = 'shared' | 'personal' | 'landlord'

export interface InventoryItem {
  id: string
  household_id: string
  name: string
  category: ItemCategory
  ownership: Ownership
  owner_member_id: string | null
  quantity: number
  condition: ItemCondition
  location: string | null
  purchase_date: string | null
  purchase_price: Numeric | null
  purchased_from: string | null
  warranty_until: string | null
  serial_number: string | null
  notes: string | null
  expense_id: string | null
  status: 'in_use' | 'disposed'
  disposed_at: string | null
  disposal_note: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface CostLine {
  household_id: string
  kind: 'bill' | 'expense' | 'rent'
  source_id: string
  title: string
  category_name: string
  category_color: string
  spent_on: string
  amount: Numeric
}

export interface MemberCost {
  household_id: string
  member_id: string
  kind: 'bill' | 'expense' | 'rent'
  source_id: string
  spent_on: string
  share: Numeric
  paid: Numeric
}

// ---------- Phase 6: notifications ----------

export type NotificationCategory = 'money' | 'chores' | 'notices' | 'events' | 'repairs' | 'house'

export interface AppNotification {
  id: string
  household_id: string
  member_id: string
  category: NotificationCategory
  kind: string
  title: string
  body: string | null
  link: string | null
  actor_member_id: string | null
  read_at: string | null
  created_at: string
}

export interface NotificationPrefs {
  muted?: NotificationCategory[]
  push_off?: NotificationCategory[]
}

// ---------- repeating bills ----------

export interface RecurringBill {
  id: string
  household_id: string
  category_id: string
  title: string
  provider: string | null
  amount: Numeric | null
  split_method: SplitMethodName
  members: string[]
  split_values: number[] | null
  due_day: number
  next_month: string
  is_active: boolean
  notes: string | null
  created_by: string | null
  created_at: string
  category_name: string
  category_color: string
  awaiting_count: number
  last_created_month: string | null
}

export interface RecurringRun {
  id: string
  household_id: string
  recurring_bill_id: string
  period_month: string
  status: 'created' | 'awaiting' | 'skipped'
  bill_id: string | null
  note: string | null
  created_at: string
}

// ---------- Move-in payments ----------

export interface HouseNote {
  id: string
  household_id: string
  title: string
  body: string
  created_by: string | null
  created_at: string
  updated_at: string
}

export type MoveInKind = 'booking' | 'deposit' | 'advance_rent' | 'security_deposit' | 'utility_deposit' | 'key_deposit' | 'agency_fee' | 'other'

export interface MoveInPayment {
  id: string
  household_id: string
  kind: MoveInKind
  title: string | null
  amount: Numeric
  paid_on: string | null
  paid_by: string | null
  refundable: boolean
  refunded_on: string | null
  refund_amount: Numeric | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}
