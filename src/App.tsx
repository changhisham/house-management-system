import { lazy, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ShieldOff } from 'lucide-react'
import { AppShell } from '@/components/layout/AppShell'
import { LogoMark } from '@/components/layout/Logo'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useProperty } from '@/hooks/useProperty'
import { isSupabaseConfigured } from '@/lib/supabase'
import { AccessDenied, LoginPage, MissingConfig, ResetRequestPage, SetPasswordPage } from '@/features/auth/AuthPages'

const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'))
const PropertyPage = lazy(() => import('@/features/properties/PropertyPage'))
const RoomDetailPage = lazy(() => import('@/features/properties/RoomDetailPage'))
const OccupantsPage = lazy(() => import('@/features/occupants/OccupantsPage'))
const OccupantDetailPage = lazy(() => import('@/features/occupants/OccupantDetailPage'))
const BillsPage = lazy(() => import('@/features/bills/BillsPage'))
const BillDetailPage = lazy(() => import('@/features/bills/BillDetailPage'))
const RecurringRulesPage = lazy(() => import('@/features/bills/RecurringRulesPage'))
const PaymentsPage = lazy(() => import('@/features/payments/PaymentsPage'))
const PaymentDetailPage = lazy(() => import('@/features/payments/PaymentDetailPage'))
const ExpensesPage = lazy(() => import('@/features/expenses/ExpensesPage'))
const CalendarPage = lazy(() => import('@/features/calendar/CalendarPage'))
const TasksPage = lazy(() => import('@/features/tasks/TasksPage'))
const MaintenancePage = lazy(() => import('@/features/maintenance/MaintenancePage'))
const MaintenanceDetailPage = lazy(() => import('@/features/maintenance/MaintenanceDetailPage'))
const InventoryPage = lazy(() => import('@/features/inventory/InventoryPage'))
const AssetDetailPage = lazy(() => import('@/features/inventory/AssetDetailPage'))
const DocumentsPage = lazy(() => import('@/features/documents/DocumentsPage'))
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'))
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage'))
const AdminsPage = lazy(() => import('@/features/admins/AdminsPage'))
const ActivityPage = lazy(() => import('@/features/activity/ActivityPage'))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'))

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LogoMark className="size-10 animate-pulse" />
    </div>
  )
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, profile, roles } = useAuth()
  const location = useLocation()
  if (loading) return <Splash />
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (profile?.status === 'invited') return <Navigate to="/auth/accept-invite" replace />
  if (profile?.status === 'disabled') return <AccessDenied reason="disabled" />
  if (!roles.length) return <AccessDenied reason="no-role" />
  return <>{children}</>
}

/** UI gate only — the database enforces every permission independently. */
function Gate({ permission, children }: { permission: string; children: ReactNode }) {
  const { can } = useAuth()
  const { propertyId } = useProperty()
  if (!can(permission, propertyId)) {
    return <EmptyState icon={ShieldOff} title="You don’t have access to this module" description="Ask the Owner to update your role if you need it." className="mt-10" />
  }
  return <>{children}</>
}

function NeedsProperty({ children }: { children: ReactNode }) {
  const { property, isLoading } = useProperty()
  const { can } = useAuth()
  if (isLoading) return null
  if (!property) {
    return can('settings.manage') ? (
      <Navigate to="/settings?setup=1" replace />
    ) : (
      <EmptyState title="No property available" description="An Owner needs to create a property or grant you access to one." className="mt-10" />
    )
  }
  return <>{children}</>
}

export default function App() {
  if (!isSupabaseConfigured) return <MissingConfig />
  const g = (perm: string, el: ReactNode) => (
    <NeedsProperty>
      <Gate permission={perm}>{el}</Gate>
    </NeedsProperty>
  )
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/reset" element={<ResetRequestPage />} />
      <Route path="/auth/update-password" element={<SetPasswordPage mode="reset" />} />
      <Route path="/auth/accept-invite" element={<SetPasswordPage mode="invite" />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index element={g('dashboard.view', <DashboardPage />)} />
        <Route path="properties" element={g('properties.view', <PropertyPage />)} />
        <Route path="rooms/:id" element={g('properties.view', <RoomDetailPage />)} />
        <Route path="occupants" element={g('occupants.view', <OccupantsPage />)} />
        <Route path="occupants/:id" element={g('occupants.view', <OccupantDetailPage />)} />
        <Route path="bills" element={g('bills.view', <BillsPage />)} />
        <Route path="bills/recurring" element={g('bills.view', <RecurringRulesPage />)} />
        <Route path="bills/:id" element={g('bills.view', <BillDetailPage />)} />
        <Route path="payments" element={g('payments.view', <PaymentsPage />)} />
        <Route path="payments/:id" element={g('payments.view', <PaymentDetailPage />)} />
        <Route path="expenses" element={g('expenses.view', <ExpensesPage />)} />
        <Route path="calendar" element={g('calendar.view', <CalendarPage />)} />
        <Route path="tasks" element={g('tasks.view', <TasksPage />)} />
        <Route path="maintenance" element={g('maintenance.view', <MaintenancePage />)} />
        <Route path="maintenance/:id" element={g('maintenance.view', <MaintenanceDetailPage />)} />
        <Route path="inventory" element={g('inventory.view', <InventoryPage />)} />
        <Route path="inventory/:id" element={g('inventory.view', <AssetDetailPage />)} />
        <Route path="documents" element={g('documents.view', <DocumentsPage />)} />
        <Route path="reports" element={g('reports.view', <ReportsPage />)} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="admins" element={<Gate permission="admins.manage"><AdminsPage /></Gate>} />
        <Route path="activity" element={<Gate permission="audit.view"><ActivityPage /></Gate>} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<EmptyState title="Page not found" description="The page you’re looking for doesn’t exist." className="mt-10" />} />
      </Route>
    </Routes>
  )
}
