/** Row types for the HomeBase schema (money columns arrive as numeric). */
export type Numeric = number | string
export type UUID = string

export interface Profile {
  id: UUID
  email: string
  full_name: string | null
  phone: string | null
  avatar_url: string | null
  status: 'invited' | 'active' | 'disabled'
  last_seen_at: string | null
  created_at: string
}

export interface Role {
  id: UUID
  key: 'owner' | 'administrator' | 'finance_admin' | 'maintenance_admin' | 'viewer'
  name: string
  description: string | null
  rank: number
}

export interface Permission {
  id: UUID
  key: string
  module: string
  description: string
}

export interface RoleAssignment {
  id: UUID
  profile_id: UUID
  role_id: UUID
  property_id: UUID | null
  created_at: string
}

export interface Property {
  id: UUID
  name: string
  address_line1: string | null
  address_line2: string | null
  city: string | null
  state: string | null
  postcode: string | null
  country: string
  currency: string
  timezone: string
  notes: string | null
  is_active: boolean
  created_at: string
}

export type RoomStatus = 'active' | 'maintenance' | 'inactive'
export interface Room {
  id: UUID
  property_id: UUID
  name: string
  floor: string | null
  room_type: string
  size_sqm: Numeric | null
  base_rent: Numeric | null
  max_occupants: number
  status: RoomStatus
  has_attached_bathroom: boolean
  features: string[]
  notes: string | null
  created_at: string
}
export interface RoomOccupancyRow extends Room {
  current_occupants: number
  current_occupant_names: string | null
  occupancy_status: 'vacant' | 'partial' | 'occupied' | 'maintenance' | 'inactive'
}

export interface Occupant {
  id: UUID
  property_id: UUID
  full_name: string
  preferred_name: string | null
  email: string | null
  phone: string | null
  id_number: string | null
  occupation: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  status: 'prospective' | 'active' | 'former'
  notes: string | null
  created_at: string
}

export interface Occupancy {
  id: UUID
  property_id: UUID
  occupant_id: UUID
  room_id: UUID
  start_date: string
  end_date: string | null
  rent_amount: Numeric | null
  deposit_amount: Numeric | null
  bill_share_weight: Numeric
  end_reason: string | null
  notes: string | null
  created_at: string
}

export interface ContributionRule {
  id: UUID
  occupancy_id: UUID
  bill_category_id: UUID | null
  mode: 'exempt' | 'weight' | 'percentage' | 'fixed'
  value: Numeric
  notes: string | null
}

export interface BillCategory {
  id: UUID
  property_id: UUID | null
  code: string
  name: string
  icon: string
  color: string
  default_allocation_method: 'equal' | 'percentage' | 'fixed'
  is_active: boolean
  sort_order: number
}

export interface AllocationTemplate {
  id: UUID
  property_id: UUID
  name: string
  description: string | null
  bill_category_id: UUID | null
  method: 'equal' | 'percentage' | 'fixed'
  proration: 'none' | 'daily'
  vacancy_policy: 'redistribute' | 'owner_absorbs'
  allow_owner_remainder: boolean
  room_values: Array<{ room_id: UUID; value: number }>
  is_active: boolean
}

export interface RecurringBillRule {
  id: UUID
  property_id: UUID
  bill_category_id: UUID
  name: string
  provider: string | null
  account_number: string | null
  frequency: 'monthly' | 'bimonthly' | 'quarterly' | 'yearly'
  anchor_date: string
  due_days_after_period: number
  estimated_amount: Numeric
  allocation_template_id: UUID | null
  end_date: string | null
  is_active: boolean
}

export interface Bill {
  id: UUID
  property_id: UUID
  bill_category_id: UUID
  recurring_rule_id: UUID | null
  title: string
  provider: string | null
  account_number: string | null
  reference: string | null
  period_start: string
  period_end: string
  issue_date: string | null
  due_date: string
  amount: Numeric
  is_estimate: boolean
  status: 'draft' | 'open' | 'void'
  void_reason: string | null
  provider_payment_status: 'unpaid' | 'paid'
  provider_paid_date: string | null
  provider_paid_method: string | null
  notes: string | null
  created_at: string
}

export interface BillSummary extends Bill {
  category_name: string
  category_code: string
  category_color: string
  category_icon: string
  finalized_allocation_id: UUID | null
  draft_allocation_id: UUID | null
  allocation_status: 'none' | 'draft' | 'finalized'
  owner_remainder: Numeric
  allocated_total: Numeric
  collected_total: Numeric
  outstanding_total: Numeric
  collection_status: 'void' | 'unallocated' | 'paid' | 'partial' | 'unpaid'
}

export interface BillAllocation {
  id: UUID
  bill_id: UUID
  status: 'draft' | 'finalized'
  method: 'equal' | 'percentage' | 'fixed'
  proration: 'none' | 'daily'
  vacancy_policy: 'redistribute' | 'owner_absorbs'
  template_id: UUID | null
  owner_remainder: Numeric
  notes: string | null
  finalized_at: string | null
  finalized_by: UUID | null
  created_at: string
}

export interface BillAllocationLine {
  id: UUID
  allocation_id: UUID
  occupant_id: UUID
  occupancy_id: UUID | null
  room_id: UUID | null
  basis_value: Numeric | null
  eligible_days: number | null
  period_days: number | null
  amount: Numeric
  note: string | null
}

export interface Receivable {
  receivable_id: UUID
  kind: 'bill_line' | 'charge'
  property_id: UUID
  occupant_id: UUID
  bill_id: UUID | null
  allocation_line_id: UUID | null
  adjustment_id: UUID | null
  description: string
  category_name: string
  category_color: string
  due_date: string
  period_start: string | null
  period_end: string | null
  original_amount: Numeric
  adjustments_total: Numeric
  paid_total: Numeric
  outstanding: Numeric
}

export interface OccupantBalanceRow {
  occupant_id: UUID
  property_id: UUID
  full_name: string
  status: Occupant['status']
  total_charged: Numeric
  total_paid: Numeric
  outstanding: Numeric
  overdue: Numeric
  credit_balance: Numeric
  net_balance: Numeric
}

export interface PaymentMethod {
  code: string
  name: string
  is_active: boolean
  sort_order: number
}

export interface Payment {
  id: UUID
  property_id: UUID
  occupant_id: UUID
  kind: 'payment' | 'reversal' | 'refund'
  reverses_payment_id: UUID | null
  amount: Numeric
  payment_method: string
  reference: string | null
  paid_at: string
  receipt_number: string
  notes: string | null
  reason: string | null
  created_at: string
  created_by: UUID | null
}
export interface PaymentSummary extends Payment {
  occupant_name: string
  payment_method_name: string
  allocated_total: Numeric
  credit_total: Numeric
  is_reversed: boolean
}

export interface PaymentAllocationRow {
  id: UUID
  payment_id: UUID
  allocation_line_id: UUID | null
  adjustment_id: UUID | null
  amount: Numeric
  reverses_allocation_id: UUID | null
}

export interface FinancialAdjustment {
  id: UUID
  property_id: UUID
  occupant_id: UUID
  allocation_line_id: UUID | null
  adjustment_type: 'charge' | 'credit_note' | 'waiver' | 'correction'
  amount: Numeric
  description: string | null
  due_date: string | null
  reason: string
  created_at: string
}

export interface CreditEntry {
  id: UUID
  occupant_id: UUID
  entry_type: 'overpayment' | 'applied' | 'refund' | 'reversal'
  amount: Numeric
  payment_id: UUID | null
  allocation_line_id: UUID | null
  adjustment_id: UUID | null
  reason: string | null
  created_at: string
}

export interface ExpenseCategory {
  id: UUID
  property_id: UUID | null
  code: string
  name: string
  color: string
  is_active: boolean
  sort_order: number
}

export interface Expense {
  id: UUID
  property_id: UUID
  expense_category_id: UUID
  maintenance_request_id: UUID | null
  asset_id: UUID | null
  contractor_id: UUID | null
  vendor: string | null
  description: string
  expense_date: string
  amount: Numeric
  payment_method: string | null
  reference: string | null
  status: 'recorded' | 'void'
  void_reason: string | null
  notes: string | null
  created_at: string
}

export interface Contractor {
  id: UUID
  property_id: UUID
  name: string
  company: string | null
  trade: string | null
  phone: string | null
  email: string | null
  rating: number | null
  notes: string | null
  is_active: boolean
}

export interface Asset {
  id: UUID
  property_id: UUID
  room_id: UUID | null
  name: string
  category: 'appliance' | 'furniture' | 'electronics' | 'fixture' | 'kitchenware' | 'other'
  brand: string | null
  model: string | null
  serial_number: string | null
  purchase_date: string | null
  purchase_price: Numeric | null
  vendor: string | null
  warranty_expiry: string | null
  condition: 'new' | 'good' | 'fair' | 'poor' | 'broken' | 'disposed'
  notes: string | null
  created_at: string
}

export interface AssetMaintenance {
  id: UUID
  asset_id: UUID
  service_date: string
  description: string
  contractor_id: UUID | null
  maintenance_request_id: UUID | null
  expense_id: UUID | null
  next_service_date: string | null
}

export type MaintenanceStatus = 'reported' | 'scheduled' | 'in_progress' | 'on_hold' | 'completed' | 'cancelled'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'
export interface MaintenanceRequest {
  id: UUID
  property_id: UUID
  room_id: UUID | null
  asset_id: UUID | null
  contractor_id: UUID | null
  assigned_to: UUID | null
  reported_by_occupant_id: UUID | null
  title: string
  description: string | null
  category: string
  priority: Priority
  status: MaintenanceStatus
  reported_date: string
  scheduled_date: string | null
  completed_date: string | null
  cost_estimate: Numeric | null
  created_at: string
}
export interface MaintenanceSummary extends MaintenanceRequest {
  room_name: string | null
  contractor_name: string | null
  asset_name: string | null
  actual_cost: Numeric
  expense_count: number
}
export interface MaintenanceUpdate {
  id: UUID
  request_id: UUID
  status_from: string | null
  status_to: string | null
  note: string
  created_at: string
  created_by: UUID | null
}

export interface HouseEvent {
  id: UUID
  property_id: UUID
  title: string
  description: string | null
  event_type: string
  start_at: string
  end_at: string
  all_day: boolean
  location: string | null
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  recurrence_interval: number
  recurrence_until: string | null
  color: string | null
  event_reminders?: Array<{ id: UUID; minutes_before: number }>
}

export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done' | 'cancelled'
export interface Task {
  id: UUID
  property_id: UUID
  series_id: UUID | null
  title: string
  description: string | null
  task_type: 'task' | 'chore'
  priority: Priority
  status: TaskStatus
  assigned_to: UUID | null
  room_id: UUID | null
  due_date: string | null
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly'
  recurrence_interval: number
  completed_at: string | null
  created_at: string
}

export interface DocumentRow {
  id: UUID
  property_id: UUID
  category: string
  title: string
  description: string | null
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number
  entity_type: string | null
  entity_id: UUID | null
  tags: string[]
  issue_date: string | null
  expiry_date: string | null
  reminder_days_before: number | null
  deleted_at: string | null
  created_at: string
}

export interface NotificationRow {
  id: UUID
  profile_id: UUID
  property_id: UUID | null
  type: string
  title: string
  body: string | null
  link: string | null
  read_at: string | null
  created_at: string
}

export interface AuditLog {
  id: UUID
  occurred_at: string
  actor_id: UUID | null
  actor_email: string | null
  property_id: UUID | null
  entity_type: string
  entity_id: UUID | null
  action: string
  before_data: Record<string, unknown> | null
  after_data: Record<string, unknown> | null
  changed_fields: string[] | null
  reason: string | null
}

export interface SystemSetting {
  id: UUID
  property_id: UUID | null
  key: string
  value: unknown
}
