import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthProvider } from '@/hooks/useAuth'
import { HouseholdProvider } from '@/hooks/useHousehold'
import { registerServiceWorker } from '@/pwa'
import { isSessionError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import '@/lib/install'
import App from './App'
import './index.css'

// If any request fails because the login is no longer valid, sign out locally:
// the auth listener clears the cache and the router sends the user to sign in.
const onSessionError = (err: unknown) => {
  if (isSessionError(err)) void supabase.auth.signOut({ scope: 'local' })
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onSessionError }),
  mutationCache: new MutationCache({ onError: onSessionError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err) => count < 2 && !(err as { code?: string })?.code && !isSessionError(err),
      refetchOnWindowFocus: true,
      // Financial data is kept in memory only — never persisted to disk.
      gcTime: 10 * 60_000,
    },
    mutations: { retry: false },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange storageKey="homebase.theme">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <HouseholdProvider>
              <TooltipProvider>
                <App />
                {/* Below the header and clear of the iPhone status bar / Dynamic Island (safe area). */}
                <Toaster richColors closeButton position="top-right" offset={{ top: "calc(env(safe-area-inset-top, 0px) + 68px)" }} mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 64px)", left: 12, right: 12 }} />
              </TooltipProvider>
            </HouseholdProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)

registerServiceWorker()
