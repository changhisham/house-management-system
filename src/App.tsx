import { lazy, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import { LogoMark } from '@/components/layout/Logo'
import { EmptyState, ErrorState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { isSupabaseConfigured } from '@/lib/supabase'
import { LoginPage, MissingConfig, ResetRequestPage, SignupPage, UpdatePasswordPage } from '@/features/auth/AuthPages'
import MfaPage from '@/features/auth/MfaPage'
import { AcceptInvitePage, WelcomePage } from '@/features/onboarding/OnboardingPages'

const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'))
const BalancesPage = lazy(() => import('@/features/balances/BalancesPage'))
const RentPage = lazy(() => import('@/features/rent/RentPage'))
const RentDetailPage = lazy(() => import('@/features/rent/RentDetailPage'))
const BillsPage = lazy(() => import('@/features/bills/BillsPage'))
const BillDetailPage = lazy(() => import('@/features/bills/BillDetailPage'))
const ExpensesPage = lazy(() => import('@/features/expenses/ExpensesPage'))
const ExpenseDetailPage = lazy(() => import('@/features/expenses/ExpenseDetailPage'))
const ChoresPage = lazy(() => import('@/features/chores/ChoresPage'))
const ChoreDetailPage = lazy(() => import('@/features/chores/ChoreDetailPage'))
const CalendarPage = lazy(() => import('@/features/calendar/CalendarPage'))
const EventDetailPage = lazy(() => import('@/features/calendar/EventDetailPage'))
const NoticesPage = lazy(() => import('@/features/notices/NoticesPage'))
const NoticeDetailPage = lazy(() => import('@/features/notices/NoticeDetailPage'))
const RemarksPage = lazy(() => import('@/features/remarks/RemarksPage'))
const RemarkDetailPage = lazy(() => import('@/features/remarks/RemarkDetailPage'))
const MaintenancePage = lazy(() => import('@/features/maintenance/MaintenancePage'))
const MaintenanceDetailPage = lazy(() => import('@/features/maintenance/MaintenanceDetailPage'))
const MoveInDetailPage = lazy(() => import('@/features/movein/MoveInDetailPage'))
const MoveInPage = lazy(() => import('@/features/movein/MoveInPage'))
const NotesPage = lazy(() => import('@/features/notes/NotesPage'))
const InventoryPage = lazy(() => import('@/features/inventory/InventoryPage'))
const ItemDetailPage = lazy(() => import('@/features/inventory/ItemDetailPage'))
const DocumentsPage = lazy(() => import('@/features/documents/DocumentsPage'))
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'))
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage'))
const MembersPage = lazy(() => import('@/features/members/MembersPage'))
const ActivityPage = lazy(() => import('@/features/activity/ActivityFeed'))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'))

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LogoMark className="size-10 animate-pulse" />
    </div>
  )
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, needsMfa } = useAuth()
  const location = useLocation()
  if (loading) return <Splash />
  const here = encodeURIComponent(location.pathname + location.search)
  if (!session) return <Navigate to={`/login?next=${here}`} replace />
  if (needsMfa) return <Navigate to={`/auth/mfa?next=${here}`} replace />
  return <>{children}</>
}

/** Signed-in users without a household go to onboarding. */
function RequireHousehold({ children }: { children: ReactNode }) {
  const { household, isLoading, error, refetch } = useHousehold()
  if (isLoading) return <Splash />
  if (error) return <div className="p-6"><ErrorState error={error} onRetry={refetch} /></div>
  if (!household) return <Navigate to="/welcome" replace />
  return <>{children}</>
}

export default function App() {
  if (!isSupabaseConfigured) return <MissingConfig />
  return (
    <ErrorBoundary>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/auth/reset" element={<ResetRequestPage />} />
      <Route path="/auth/update-password" element={<UpdatePasswordPage />} />
      <Route path="/auth/mfa" element={<MfaPage />} />
      <Route path="/invite/:token" element={<AcceptInvitePage />} />
      <Route path="/welcome" element={<RequireAuth><WelcomePage /></RequireAuth>} />
      <Route
        element={
          <RequireAuth>
            <RequireHousehold>
              <AppShell />
            </RequireHousehold>
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="balances" element={<BalancesPage />} />
        <Route path="rent" element={<RentPage />} />
        <Route path="rent/:id" element={<RentDetailPage />} />
        <Route path="bills" element={<BillsPage />} />
        <Route path="bills/:id" element={<BillDetailPage />} />
        <Route path="expenses" element={<ExpensesPage />} />
        <Route path="expenses/:id" element={<ExpenseDetailPage />} />
        <Route path="chores" element={<ChoresPage />} />
        <Route path="chores/:id" element={<ChoreDetailPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="calendar/events/:id" element={<EventDetailPage />} />
        <Route path="notices" element={<NoticesPage />} />
        <Route path="notices/:id" element={<NoticeDetailPage />} />
        <Route path="remarks" element={<RemarksPage />} />
        <Route path="remarks/:id" element={<RemarkDetailPage />} />
        <Route path="maintenance" element={<MaintenancePage />} />
        <Route path="maintenance/:id" element={<MaintenanceDetailPage />} />
        <Route path="movein" element={<MoveInPage />} />
        <Route path="movein/:id" element={<MoveInDetailPage />} />
        <Route path="notes" element={<NotesPage />} />
        <Route path="inventory" element={<InventoryPage />} />
        <Route path="inventory/:id" element={<ItemDetailPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="members" element={<MembersPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<EmptyState title="Page not found" description="The page you’re looking for doesn’t exist." className="mt-10" />} />
      </Route>
    </Routes>
    </ErrorBoundary>
  )
}
