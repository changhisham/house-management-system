import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

const RELOAD_KEY = 'homebase.chunk-reload'

/** A deploy happened while this tab was open, so an old page file is gone. */
const isStaleChunk = (e: unknown) =>
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(String((e as Error)?.message ?? e))

/**
 * Catches rendering crashes so a bug in one screen shows a way out instead
 * of a blank page. Stale page files after a deploy reload the app once.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: unknown }> {
  state = { error: null as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (isStaleChunk(error) && !sessionStorage.getItem(RELOAD_KEY)) {
      sessionStorage.setItem(RELOAD_KEY, '1')
      window.location.reload()
      return
    }
    console.error('HomeBase crashed while rendering', error, info.componentStack)
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Navigating to another page clears the error.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
    if (!this.state.error) sessionStorage.removeItem(RELOAD_KEY)
  }

  render() {
    if (!this.state.error) return this.props.children
    const stale = isStaleChunk(this.state.error)
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive"><AlertTriangle className="size-6" /></span>
        <h1 className="text-lg font-semibold">{stale ? 'HomeBase was updated' : 'Something went wrong on this page'}</h1>
        <p className="text-sm text-muted-foreground">
          {stale ? 'Reload to get the latest version.' : 'Your data is safe. Reload to try again, or go back to the dashboard.'}
        </p>
        <div className="flex gap-2">
          <Button onClick={() => window.location.reload()}><RotateCw /> Reload</Button>
          {!stale && <Button variant="outline" onClick={() => window.location.assign('/')}>Dashboard</Button>}
        </div>
      </div>
    )
  }
}
