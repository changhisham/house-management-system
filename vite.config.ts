import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  // Shown at the bottom of Settings and More. Bump "version" in package.json to change it.
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'HomeBase — for housemates',
        short_name: 'HomeBase',
        description: 'Rent, bills, shared expenses, chores and the house calendar for housemates who rent together.',
        theme_color: '#121a2b',
        background_color: '#121a2b',
        display: 'standalone',
        orientation: 'portrait',
        id: '/',
        start_url: '/',
        scope: '/',
        categories: ['lifestyle', 'finance', 'productivity'],
        shortcuts: [
          { name: 'Add a shared expense', short_name: 'Expense', url: '/expenses?new=1', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
          { name: 'Balances', short_name: 'Balances', url: '/balances', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
          { name: 'Chores', short_name: 'Chores', url: '/chores', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
          { name: 'Notice board', short_name: 'Notices', url: '/notices', icons: [{ src: 'pwa-192x192.png', sizes: '192x192' }] },
        ],
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Only the static shell is precached.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Export libraries are loaded on demand online; keep the install small.
        globIgnores: ['**/exceljs*', '**/jspdf*', '**/html2canvas*', '**/purify*', '**/index.es-*'],
        // Push and notification-click handlers (public/push-sw.js).
        importScripts: ['push-sw.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/auth\//],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            // Never cache API, auth, storage or realtime responses (financial/personal data).
            urlPattern: ({ url }) => url.hostname.endsWith('.supabase.co') || url.pathname.startsWith('/rest/') || url.pathname.startsWith('/auth/v1') || url.pathname.startsWith('/storage/'),
            handler: 'NetworkOnly',
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('recharts') || id.includes('d3-')) return 'charts'
          if (id.includes('@supabase')) return 'supabase'
        },
      },
    },
  },
})
